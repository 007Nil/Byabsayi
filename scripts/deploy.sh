#!/usr/bin/env bash
#
# Puts the commit checked out in this clone live, on the server itself:
#
#   cd /opt/byabsayi/repo && git pull --ff-only && scripts/deploy.sh
#
# The new release is built and tried out in its own folder while the game keeps running. Only then is
# the `current` link switched and the service restarted. If the service is not healthy afterwards, the
# link goes back to the release before. docs/deploy.md describes the folders and the service.
#
#   --prepare   build the first release and link it, without touching the service
#
# Exits with 0 if the new release is live, 1 if the old one still is, and 2 if somebody has to look.

set -euo pipefail
# The service runs as another user, who has to be able to read all of it.
umask 022

BASE=${DEPLOY_BASE:-/opt/byabsayi}
SERVICE=${DEPLOY_SERVICE:-app}
HEALTH_URL=${DEPLOY_HEALTH_URL:-http://127.0.0.1:3000/health}
# For trying the release out before it goes live. Nothing else may listen there.
TRIAL_PORT=${DEPLOY_TRIAL_PORT:-3999}
KEEP=${DEPLOY_KEEP:-3}
# Seconds to wait for a healthy answer, and how many good answers in a row are enough. The service
# restarts after a crash, so a single one may come from a server that is about to crash again.
HEALTH_WAIT=${DEPLOY_HEALTH_WAIT:-30}
HEALTHY_ANSWERS=5
MIN_FREE_MB=1000
SYSTEMCTL=${DEPLOY_SYSTEMCTL:-sudo systemctl}

RELEASES=$BASE/releases
CURRENT=$BASE/current

building=''
trial_pid=''
previous=''
# From just before the link is switched until the new release has proved itself.
switched=no

say() { printf '%s\n' "$*"; }
fail() {
  printf 'Deploy failed: %s\n' "$*" >&2
  exit 1
}
# Deliberately split into words, because the default has two.
# shellcheck disable=SC2086
service() { $SYSTEMCTL "$@"; }

is_healthy() { curl --fail --silent --max-time 2 --output /dev/null "$1"; }

# Whether the address gives enough good answers in a row before time runs out.
wait_healthy() {
  local url=$1 good=0 end=$((SECONDS + HEALTH_WAIT))
  while ((SECONDS < end)); do
    if is_healthy "$url"; then good=$((good + 1)); else good=0; fi
    ((good >= HEALTHY_ANSWERS)) && return 0
    sleep 1
  done
  return 1
}

# Renaming replaces the link in one step, so there is no moment without one.
point_current_at() {
  ln -sfn "$1" "$CURRENT.new" && mv -T "$CURRENT.new" "$CURRENT"
}

stop_trial() {
  [[ -n $trial_pid ]] || return 0
  kill "$trial_pid" 2>/dev/null || true
  wait "$trial_pid" 2>/dev/null || true
  trial_pid=''
}

roll_back() {
  if [[ -z $previous ]]; then
    say 'There is no earlier release to go back to.' >&2
    return 1
  fi
  say "Going back to $(basename "$previous")" >&2
  point_current_at "$previous" && service restart "$SERVICE" && wait_healthy "$HEALTH_URL"
}

# Runs however the script ends, also on Ctrl+C or when the connection to the server drops.
clean_up() {
  # A failed build ends with a number of its own, which must not be mistaken for one of ours.
  local status=$(($? == 0 ? 0 : 1))
  # Whatever happens here must not stop the rest, and nor may a second Ctrl+C or a closed terminal.
  set +e
  trap '' INT TERM HUP PIPE
  stop_trial
  [[ -n $building ]] && rm -rf "$building"
  if [[ $switched == yes ]]; then
    if roll_back; then
      say 'The previous release is live again.' >&2
      status=1
    else
      say "The game may be down. Look at: sudo journalctl -u $SERVICE -n 50 --no-pager" >&2
      status=2
    fi
  fi
  exit "$status"
}

build() {
  local folder=$1
  # If memory runs out, the kernel should end the build and not the game.
  echo 800 2>/dev/null >/proc/self/oom_score_adj || true
  cd "$folder"
  # Development packages are needed to build, even if the shell has NODE_ENV=production.
  nice -n 15 npm ci --include=dev --no-audit --no-fund
  nice -n 15 npm run build
  nice -n 15 npm ci --omit=dev --no-audit --no-fund
}

try_out() {
  local folder=$1 url="http://127.0.0.1:$TRIAL_PORT/health"
  is_healthy "$url" && fail "something else is listening on port $TRIAL_PORT"
  # Without SAVE_FILE, so that it cannot touch the games being played.
  (cd "$folder" && exec env -u SAVE_FILE -u PUBLIC_ORIGIN NODE_ENV=production HOST=127.0.0.1 PORT="$TRIAL_PORT" node server/dist/index.js) &
  trial_pid=$!
  wait_healthy "$url" && kill -0 "$trial_pid" 2>/dev/null || fail 'the new release does not start'
  stop_trial
}

remove_old_releases() {
  local release
  # Names begin with the time, so sorting them backwards puts the newest first.
  find "$RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r | tail -n "+$((KEEP + 1))" | while read -r release; do
    [[ $RELEASES/$release == "$1" || $RELEASES/$release == "$previous" ]] || rm -rf "${RELEASES:?}/$release"
  done
}

main() {
  local prepare=no repo commit release
  case ${1:-} in
    '') ;;
    --prepare) prepare=yes ;;
    *) fail "unknown option $1" ;;
  esac

  [[ $EUID -ne 0 ]] || fail 'run this as the user who owns the folders, not as root'
  local tool
  for tool in git node npm curl flock tar; do command -v "$tool" >/dev/null || fail "$tool is not installed"; done
  repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
  [[ -w $BASE ]] || fail "$BASE does not exist, or $USER may not write there"
  mkdir -p "$RELEASES"
  exec 9>"$BASE/.deploy.lock"
  flock -n 9 || fail 'another deploy is running'

  if [[ -e $CURRENT || -L $CURRENT ]]; then
    [[ $prepare == no ]] || fail "$CURRENT exists already, so run this without --prepare"
    [[ -L $CURRENT ]] || fail "$CURRENT is not a link"
    previous=$(readlink -f "$CURRENT")
    # Left out rather than gone back to, if somebody removed it.
    [[ -d $previous ]] || previous=''
  fi
  if [[ $prepare == no ]]; then
    # Otherwise the old game would be restarted, found healthy, and taken for the new one.
    [[ $(service show --property=WorkingDirectory --value "$SERVICE") == "$CURRENT" ]] ||
      fail "the service $SERVICE does not run from $CURRENT; docs/deploy.md has the one-time move"
  fi
  (($(df --output=avail -m "$BASE" | tail -n 1) >= MIN_FREE_MB)) || fail "less than $MIN_FREE_MB MB is free on the disk"

  trap clean_up EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP

  # Left behind if an earlier deploy was killed outright.
  rm -rf "$RELEASES"/*.partial
  commit=$(git -C "$repo" rev-parse --short=10 HEAD)
  [[ -z $(git -C "$repo" status --porcelain) ]] || say 'Note: changes that are not committed are not deployed.'
  release=$RELEASES/$(date -u +%Y%m%d-%H%M%S)-$commit
  building=$release.partial

  say "Building $commit. The game keeps running."
  mkdir "$building"
  git -C "$repo" archive HEAD | tar -x -C "$building"
  # In its own process, which leaves errexit on: `build || fail` would ignore errors inside.
  (build "$building")
  [[ -f $building/client/dist/index.html ]] || fail 'the build has no web client'
  say 'Trying it out'
  try_out "$building"
  mv "$building" "$release"
  building=''

  if [[ $prepare == yes ]]; then
    point_current_at "$release"
    say "Ready: $release. Now change the service as docs/deploy.md describes."
    return
  fi

  # Asks for the password again if sudo has forgotten it during the build, while nothing has changed.
  service show --property=MainPID "$SERVICE" >/dev/null
  say 'Switching'
  switched=yes
  point_current_at "$release"
  service restart "$SERVICE"
  wait_healthy "$HEALTH_URL" || fail "no healthy answer from $HEALTH_URL"
  switched=no
  say "Live: $(basename "$release")"
  remove_old_releases "$release" || say 'Note: old releases could not be removed.'
}

# Read as a whole before it runs, so that a change to this file cannot affect a deploy in progress.
main "$@"
exit
