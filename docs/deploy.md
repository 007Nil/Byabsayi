# Deploying with nginx, systemd and Let's Encrypt

For one small Debian 12 server that already has a domain name pointing at it, nginx and certbot. Replace `game.example` with the domain throughout. The game listens on `127.0.0.1:3000`, and only nginx can reach it.

## 1. Node and the service

Debian's own Node 18 is too old.

```sh
curl -fsSL https://deb.nodesource.com/setup_26.x -o /tmp/node.sh && sudo bash /tmp/node.sh
sudo apt install -y nodejs git
id appuser || sudo useradd --system --no-create-home appuser
```

`/etc/systemd/system/app.service`:

```ini
[Unit]
Description=Byabsayi game server
After=network.target

[Service]
User=appuser
WorkingDirectory=/opt/byabsayi/current
ExecStart=/usr/bin/node server/dist/index.js
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=3000
Environment=TRUST_PROXY_HOPS=1
Environment=PUBLIC_ORIGIN=https://game.example
StateDirectory=byabsayi
StateDirectoryMode=0700
Environment=SAVE_FILE=/var/lib/byabsayi/games.json
Restart=always
RestartSec=2
TimeoutStopSec=15
MemoryMax=700M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

At most 4 rooms can be open at once. To allow more, add a line such as `Environment=MAX_ROOMS=10`.

`PUBLIC_ORIGIN` is only the scheme and domain, without `/byabsayi`. `appuser` can read the game's files but not change them. `StateDirectory` creates `/var/lib/byabsayi`, the one folder it may write to, where [saved games](#saved-games) are kept.

## 2. The game

Everything is in `/opt/byabsayi`: `repo` is a clone, `releases` has a folder for each version built, and `current` links to the one that runs.

**Memory.** Building needs far more memory than playing. On a server with 1 GB, such as an e2-micro, add swap first, once:

```sh
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Then, as your own user, not root:

```sh
sudo mkdir -p /opt/byabsayi && sudo chown $USER: /opt/byabsayi
git clone https://github.com/007Nil/Byabsayi.git /opt/byabsayi/repo
/opt/byabsayi/repo/scripts/deploy.sh --prepare
sudo systemctl daemon-reload
sudo systemctl enable --now app
curl http://127.0.0.1:3000/health    # {"status":"ok"}
```

`--prepare` builds the first release and makes the `current` link, and is only for the first time.

## 3. nginx

`/etc/nginx/sites-available/app`, linked from `sites-enabled`:

```nginx
limit_req_zone $binary_remote_addr zone=sockets:10m rate=1r/s;
limit_conn_zone $binary_remote_addr zone=clients:10m;

server {
    listen 80;
    server_name game.example;

    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    # The game opens at /byabsayi/. Its files and game connection stay at /assets/ and /socket.io/.
    location = / {
        return 302 /byabsayi/$is_args$args;
    }
    location = /byabsayi {
        return 301 /byabsayi/$is_args$args;
    }
    location = /byabsayi/ {
        proxy_pass http://127.0.0.1:3000/;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
    }

    location /socket.io/ {
        limit_req zone=sockets burst=20 nodelay;
        limit_conn clients 50;
        limit_req_status 429;
        limit_conn_status 429;
        proxy_pass http://127.0.0.1:3000;
        # Setting any header here drops the ones set above, so they are repeated.
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
```

```sh
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d game.example --redirect
```

- **Reload after every change.** Until then nginx keeps using the old file.
- **Invitation links** are `/byabsayi/?room=...`. Older ones start at `/?room=...`, so keep the redirect from `/` for them and for anyone who types only the domain.
- **Another app on the same domain** must not use `/`, `/assets/`, `/app/`, `/icon.svg` or `/socket.io/`.
- **To open the game at the top of the domain instead,** leave out the three `location =` blocks.
- **There is no password.** Anyone with the address can open the game. `auth_basic` in `location /` and `location = /byabsayi/` adds one to the page. Leave it off `/socket.io/`, because not every browser sends the password there.

## 4. Check it

Open `https://game.example/byabsayi/` on a phone using mobile data and create a room, then:

```sh
sudo journalctl -u app | grep "First connection"
```

It should show the phone's public address, not `127.0.0.1`. The firewall should let in ports 80 and 443 but not 3000.

## Updating

```sh
cd /opt/byabsayi/repo && git pull --ff-only && scripts/deploy.sh
```

Games go on while the new version is built and tried out, which can take many minutes on a small server. Then the service restarts. Players see "Connection lost" for some seconds and return to their seats, and their pages reload once to get the new version.

- **If anything fails before the switch,** the old version simply keeps running.
- **If the new version is not healthy after it,** the script goes back to the previous one by itself. It also does so if you press Ctrl+C or lose the connection to the server.
- **The last lines say what happened.** The script ends with 0 if the new version is live, 1 if the old one still is, and 2 if the game may be down.
- **It asks for your password** if `sudo` does, once more just before the switch. It needs no other secrets.

**If the build runs out of memory** even with swap, stop the game while building. Its games are saved, and the last command matters only if the deploy failed:

```sh
sudo systemctl stop app
scripts/deploy.sh
sudo systemctl start app
```

**To go back later,** choose one of the three releases that are kept:

```sh
ls /opt/byabsayi/releases
ln -sfn /opt/byabsayi/releases/<name> /opt/byabsayi/current && sudo systemctl restart app
```

A version from before a change to the save file's format cannot read it. It then starts without the games, and keeps the file as `games.json.refused`.

A version from before short games and removals does read newer files, but plays short games on as full ones and lets removed players join again.

## Saved games

With `SAVE_FILE` set, the server writes its games there when it stops, and up to 30 seconds after a change while it runs. So a normal restart loses nothing, and a crash about half a minute of play. While nobody is connected the clocks stand still, and a player's time goes on when somebody returns.

The file holds the key to every seat and the cards still to come, so only `appuser` may read it. Do not copy it anywhere public. To throw all games away, stop the service, delete everything in `/var/lib/byabsayi`, and start it again.

## Moving from a clone in /opt/app

Earlier versions of this guide ran the game directly from a clone in `/opt/app`. To move, once:

1. Do step 2 above, but stop after `--prepare`. The old game keeps running meanwhile.
2. Wait for a moment without a game. The old version cannot save, so this restart is the last to end games.
3. Keep a copy of the service file, then edit it. Change `WorkingDirectory`, and add the lines from `StateDirectory` to `SAVE_FILE` as in step 1:

   ```sh
   sudo cp /etc/systemd/system/app.service /root/app.service.old
   sudo nano /etc/systemd/system/app.service
   sudo systemctl daemon-reload && sudo systemctl restart app
   curl --retry 10 --retry-connrefused http://127.0.0.1:3000/health
   sudo ls -l /var/lib/byabsayi    # games.json, -rw-------
   ```

4. Once it has worked for some days, delete `/opt/app`.

If it does not work, copy the old file back, then `daemon-reload` and `restart` again. nginx needs no change.

## When something is wrong

| What you see | Likely cause |
| --- | --- |
| 502 Bad Gateway | The game is not running, or nginx points to another port. Compare `curl http://127.0.0.1:3000/health` with `proxy_pass`, and reload nginx |
| The page opens but no room can be created | The `/socket.io/` block is missing, or `PUBLIC_ORIGIN` is not the address in the browser |
| `Games could not be saved` in the log | `StateDirectory` is missing from the service file, or `SAVE_FILE` points elsewhere. Play goes on, but a restart ends the games |
| Deploying says the service does not run from `current` | The one-time [move](#moving-from-a-clone-in-optapp) is not finished, or `daemon-reload` was forgotten |
| `Unit file app.service does not exist` | The service file has not been created; see step 1 |

```sh
sudo systemctl status app --no-pager
sudo journalctl -u app -n 50 --no-pager
sudo tail -n 50 /var/log/nginx/error.log
```
