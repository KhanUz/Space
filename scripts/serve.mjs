// One command to run the wall against a build: build the client, stop
// any server of this checkout still holding the port, start the server,
// wait for its health answer, and stream its log.
//
//   npm run serve            build, then run on the configured port
//   npm run restart          same, without rebuilding
//   npm run serve -- --seed  seed demo data into DATA_DIR before the start
//
// The port comes from PORT, then .env, then the server's default 3000.
// Only processes of THIS checkout are stopped: the match is the absolute
// server path plus a PORT environment that resolves to the same port,
// so test worlds and the verify suites on other ports are left alone.

import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(repo, 'src/server/src/index.ts');

const flags = process.argv.slice(2);
const wantsSeed = flags.includes('--seed');
const skipBuild = flags.includes('--no-build');

const envPort = (p) => {
  if (!existsSync(p)) return '';
  const env = readFileSync(p, 'utf8');
  const line = env.split('\n').find((l) => /^PORT=/.test(l));
  return line ? line.split('=')[1].trim() : '';
};
const PORT = String(process.env.PORT ?? envPort(path.join(repo, '.env')) ?? '3000');
const normalised = (value) => (value === undefined || value === '' ? '3000' : String(value));

const procEnv = (pid) => {
  try {
    const env = readFileSync(`/proc/${pid}/environ`, 'utf8');
    return Object.fromEntries(
      env.split('\0').filter(Boolean).map((pair) => {
        const eq = pair.indexOf('=');
        return [pair.slice(0, eq), pair.slice(eq + 1)];
      }),
    );
  } catch {
    return null; // not ours to read: not ours to kill
  }
};

/** Every pid running this checkout's server entry on our port. */
function serversOfThisPort() {
  const mine = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    if (pid === process.pid) continue;
    let cmdline = '';
    try {
      cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ');
    } catch {
      continue;
    }
    if (!cmdline.includes('src/server/src/index.ts') && !cmdline.includes(repo + '/src/server')) continue;
    const env = procEnv(pid);
    if (!env) continue;
    if (normalised(env.PORT) !== PORT) continue;
    if (!cmdline.includes(serverEntry)) continue;
    mine.push(pid);
  }
  return mine;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Stop the stale servers and wait for the port to be free again. */
async function clearPort() {
  const stale = serversOfThisPort();
  for (const pid of stale) {
    console.log(`stopping the old server (pid ${pid})`);
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
  if (stale.length === 0) return;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const left = stale.filter((pid) => existsSync(`/proc/${pid}`));
    if (left.length === 0) {
      await sleep(400); // a moment for the socket itself to close
      return;
    }
    await sleep(200);
  }
  for (const pid of stale) {
    if (existsSync(`/proc/${pid}`)) {
      console.log(`pid ${pid} would not stop; sending SIGKILL`);
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* gone after all */
      }
    }
  }
  await sleep(600);
}

const run = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', cwd: repo });
    child.on('exit', (code, signal) =>
      code === 0 && signal === null ? resolve() : reject(new Error(`${command} exited (${code ?? signal})`)),
    );
  });

async function health() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok ? ((await res.json()) ?? {}) : null;
  } catch {
    return null;
  }
}

if (!skipBuild) await run('npm', ['run', 'build']);

await clearPort();

const childEnv = { ...process.env, PORT };
if (wantsSeed) {
  console.log(`seeding demo data (DATA_DIR=${childEnv.DATA_DIR ?? 'data/'})`);
  await run('node', ['scripts/seed.mjs']);
}

console.log(`starting the server on port ${PORT} — logs below, Ctrl-C stops it`);
const server = spawn('node', [serverEntry], { stdio: 'inherit', cwd: repo, env: childEnv });
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.kill();
    process.exit(0);
  });
}
server.on('exit', (code) => process.exit(code ?? 0));

// Wait for the first healthy answer, then say what is where. The
// script stays alive while the server runs; Ctrl-C stops both.
const deadline = Date.now() + 20000;
while (Date.now() < deadline) {
  const ok = await health();
  if (ok) {
    console.log(`\ntoday wall on http://localhost:${PORT}  (news: ${ok.news ?? '?'})`);
    break;
  }
  if (server.exitCode !== null) {
    console.error(`the server exited before answering (${server.exitCode})`);
    process.exit(server.exitCode ?? 1);
  }
  await sleep(300);
  if (Date.now() >= deadline) {
    console.error('the server did not answer its health route within 20s; check the log above');
    process.exit(1);
  }
}
