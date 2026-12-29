import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Runs deploy.sh against a stand-in for the server: a small project that builds in no time, and a
 * stand-in for systemctl that runs whatever the `current` link points to.
 */

const SCRIPT = fileURLToPath(new URL('./deploy.sh', import.meta.url));

let base: string;
let repo: string;
let env: NodeJS.ProcessEnv;
let healthUrl: string;
let trialPort: number;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@game.example', ...args], { encoding: 'utf8' });

/** Commits a version of the stand-in game. `start` runs before it listens and `build` instead of the build. */
function commit(version: string, { start = '', build = 'node build.mjs' } = {}): string {
  const server = `import { createServer } from 'node:http';
    ${start}
    createServer((req, res) => res.end('${version}')).listen(process.env.PORT, process.env.HOST);`;
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'stand-in', version: '1.0.0', type: 'module', scripts: { build } }));
  writeFileSync(join(repo, 'package-lock.json'), JSON.stringify({ name: 'stand-in', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'stand-in', version: '1.0.0' } } }));
  writeFileSync(
    join(repo, 'build.mjs'),
    `import { mkdirSync, writeFileSync } from 'node:fs';
    mkdirSync('server/dist', { recursive: true });
    mkdirSync('client/dist', { recursive: true });
    writeFileSync('client/dist/index.html', '');
    writeFileSync('server/dist/index.js', ${JSON.stringify(server)});`,
  );
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', version);
  return git('rev-parse', '--short=10', 'HEAD').trim();
}

interface Outcome {
  status: number | null;
  output: string;
}

function run(args: string[] = [], onStart: (child: ChildProcess, output: () => string) => void = () => {}): Promise<Outcome> {
  // A group of its own, as in a terminal, so that a signal can reach all of it.
  const child = spawn(join(repo, 'scripts/deploy.sh'), args, { env, detached: true });
  let output = '';
  child.stdout.on('data', (data) => (output += data));
  child.stderr.on('data', (data) => (output += data));
  onStart(child, () => output);
  return new Promise((resolve) => child.on('close', (status) => resolve({ status, output })));
}

const live = async (): Promise<string> => (await fetch(healthUrl)).text();
const releases = () => readdirSync(join(base, 'releases')).sort();
const current = () => basename(readlinkSync(join(base, 'current')));
const pid = () => Number(readFileSync(join(base, 'pid'), 'utf8'));

function stopService(): void {
  try {
    process.kill(pid());
  } catch {
    // Not running.
  }
}

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'byabsayi-deploy-'));
  repo = join(base, 'repo');
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  cpSync(SCRIPT, join(repo, 'scripts/deploy.sh'));
  git('init', '-q');
  const port = await freePort();
  trialPort = await freePort();
  healthUrl = `http://127.0.0.1:${port}/health`;

  // The lock is on descriptor 9. A real service is started by systemd and does not inherit it.
  const systemctl = join(base, 'systemctl');
  writeFileSync(
    systemctl,
    `#!/usr/bin/env bash
case $1 in
  show) [[ $* == *WorkingDirectory* ]] && echo "$(cat ${base}/workdir)"; exit 0 ;;
  restart)
    echo restart >>${base}/calls
    [[ -f ${base}/pid ]] && kill "$(cat ${base}/pid)" 2>/dev/null
    while curl -s -o /dev/null ${healthUrl}; do sleep 0.05; done
    cd ${base}/current || exit 1
    LIVE=1 HOST=127.0.0.1 PORT=${port} setsid node server/dist/index.js >/dev/null 2>&1 9>&- &
    echo $! >${base}/pid
    ;;
  *) exit 1 ;;
esac
`,
  );
  chmodSync(systemctl, 0o755);
  writeFileSync(join(base, 'workdir'), join(base, 'current'));
  env = {
    ...process.env,
    SAVE_FILE: '/must/not/be/used',
    DEPLOY_BASE: base,
    DEPLOY_SYSTEMCTL: systemctl,
    DEPLOY_HEALTH_URL: healthUrl,
    DEPLOY_TRIAL_PORT: String(trialPort),
    // Five good answers take at least four seconds, and more on a busy machine.
    DEPLOY_HEALTH_WAIT: '12',
  };
});
afterEach(() => {
  stopService();
  rmSync(base, { recursive: true, force: true });
});

/** The first release, live. */
async function installed(version = 'one'): Promise<string> {
  commit(version);
  expect(await run(['--prepare'])).toMatchObject({ status: 0 });
  execFileSync(env.DEPLOY_SYSTEMCTL!, ['restart', 'app'], { stdio: 'ignore' });
  await vi.waitFor(async () => expect(await live()).toBe(version), { timeout: 5_000 });
  return current();
}

describe('deploy.sh', { timeout: 300_000 }, () => {
  it('prepares the first release without the service, then replaces it and keeps only a few', async () => {
    const first = await installed();
    expect(readFileSync(join(base, 'calls'), 'utf8')).toBe('restart\n');
    expect(await run(['--prepare'])).toMatchObject({ status: 1, output: expect.stringContaining('exists already') });

    // The trial must not see the save file of the games being played.
    const second = commit('two', { start: `if (process.env.SAVE_FILE && !process.env.LIVE) process.exit(1);` });
    for (const old of ['20200101-000000-aaaaaaaaaa', '20200102-000000-bbbbbbbbbb', '20200103-000000-cccccccccc.partial']) mkdirSync(join(base, 'releases', old));
    env.DEPLOY_KEEP = '1';
    const outcome = await run();
    expect(outcome, outcome.output).toMatchObject({ status: 0 });
    expect(await live()).toBe('two');
    expect(current()).toContain(second);
    // The one before stays, whatever the number to keep.
    expect(releases()).toEqual([first, current()]);
  });

  it('leaves the game alone when the build fails, the release does not start, or its port is taken', async () => {
    const first = await installed();
    commit('two', { build: 'exit 2' });
    expect(await run()).toMatchObject({ status: 1 });
    commit('three', { build: 'true' });
    expect(await run()).toMatchObject({ status: 1, output: expect.stringContaining('no web client') });
    commit('four', { start: 'throw new Error("broken");' });
    expect(await run()).toMatchObject({ status: 1, output: expect.stringContaining('does not start') });
    commit('five');
    const other = createServer((socket) => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')).listen(trialPort, '127.0.0.1');
    expect(await run()).toMatchObject({ status: 1, output: expect.stringContaining('something else is listening') });
    other.close();

    expect(await live()).toBe('one');
    expect(readFileSync(join(base, 'calls'), 'utf8')).toBe('restart\n');
    expect([releases(), current()]).toEqual([[first], first]);
  });

  it('goes back when the new release crashes only once it is live', async () => {
    const first = await installed();
    commit('two', { start: 'if (process.env.LIVE) process.exit(1);' });
    const crashed = await run();
    expect(crashed).toMatchObject({ status: 1, output: expect.stringContaining('The previous release is live again.') });
    expect([await live(), current()]).toEqual(['one', first]);
  });

  it('goes back when the new release answers at first and crashes soon after', async () => {
    const first = await installed();
    commit('two', { start: 'if (process.env.LIVE) setTimeout(() => process.exit(1), 2_000);' });
    expect(await run()).toMatchObject({ status: 1 });
    expect([await live(), current()]).toEqual(['one', first]);
  });

  it('says so when even the previous release does not come back', async () => {
    await installed();
    rmSync(join(base, 'current', 'server/dist/index.js'));
    commit('two', { start: 'if (process.env.LIVE) process.exit(1);' });
    expect(await run()).toMatchObject({ status: 2, output: expect.stringContaining('The game may be down') });
  });

  it('goes back when it is interrupted after the switch, and stops cleanly before it', async () => {
    const first = await installed();
    commit('two');
    const interruptAt = (text: string, signal: NodeJS.Signals) =>
      run([], (child, output) => {
        const waiting = setInterval(() => {
          if (!output().includes(text)) return;
          clearInterval(waiting);
          setTimeout(() => process.kill(-child.pid!, signal), 700);
        }, 20);
      });
    expect(await interruptAt('Trying it out', 'SIGINT')).toMatchObject({ status: 1 });
    expect(readFileSync(join(base, 'calls'), 'utf8')).toBe('restart\n');
    expect(releases()).toEqual([first]);
    await expect(fetch(`http://127.0.0.1:${trialPort}/health`)).rejects.toThrow();

    // As when the connection to the server drops.
    expect(await interruptAt('Switching', 'SIGHUP')).toMatchObject({ status: 1 });
    expect([await live(), current()]).toEqual(['one', first]);
  });

  it('refuses a service that runs from somewhere else, a second deploy and unknown options', async () => {
    await installed();
    commit('two');
    writeFileSync(join(base, 'workdir'), '/opt/app');
    expect(await run()).toMatchObject({ status: 1, output: expect.stringContaining('does not run from') });
    writeFileSync(join(base, 'workdir'), join(base, 'current'));
    const holder = spawn('flock', [join(base, '.deploy.lock'), 'sleep', '30'], { detached: true });
    await vi.waitFor(async () => expect(await run()).toMatchObject({ status: 1, output: expect.stringContaining('another deploy is running') }), { timeout: 5_000 });
    process.kill(-holder.pid!);
    expect(await run(['--force'])).toMatchObject({ status: 1, output: expect.stringContaining('unknown option') });
    expect(await live()).toBe('one');
    expect(existsSync(join(base, 'releases'))).toBe(true);
  });
});
