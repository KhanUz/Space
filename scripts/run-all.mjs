#!/usr/bin/env node
// run-all: every acceptance suite against its own fresh server, so no
// suite inherits another's data or its rate-limit bucket.
//
//   node scripts/run-all.mjs            # all suites
//   node scripts/run-all.mjs m1 m5      # a subset
//
// Server code is run straight from TypeScript (node 26 type-stripping);
// the client suites exercise the build in dist/client.
import { spawn, spawnSync } from 'node:child_process';
import { rmSync, mkdirSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = Number(process.env.PORT ?? 3199);
const BASE = `http://127.0.0.1:${PORT}`;
const WORK = '/tmp/opencode/run-all';

/** The suites: name → { kind, script }. Server suites get a fresh data dir. */
const SUITES = [
  { name: 'permissions', kind: 'unit', argv: ['--test', 'src/server/src/__tests__/permissions.test.ts'] },
  { name: 'm1', kind: 'server', argv: ['scripts/verify-m1.mjs'], env: { ADMIN_USERNAME: 'alice' } },
  { name: 'm4', kind: 'server', argv: ['scripts/verify-m4.mjs'] },
  { name: 'm5', kind: 'server', argv: ['scripts/verify-m5.mjs'], env: { ADMIN_HERE: 'alice', ADMIN_USERNAME: 'alice' } },
  { name: 'auth', kind: 'server', argv: ['scripts/verify-auth.mjs'], env: { ADMIN_HERE: 'alice', ADMIN_USERNAME: 'alice' }, build: true },
  { name: 'groups', kind: 'server', argv: ['scripts/verify-groups.mjs'], env: { ADMIN_USERNAME: 'alice' }, build: true },
  { name: 'build-ui', kind: 'server', argv: ['scripts/verify-build.mjs'], build: true, serve: 'dist' },
];

const wanted = process.argv.slice(2);
const list = wanted.length ? SUITES.filter((s) => wanted.includes(s.name)) : SUITES;
if (list.length === 0) {
  console.error(`no such suite; pick from: ${SUITES.map((s) => s.name).join(' ')}`);
  process.exit(2);
}

let server = null;
const stopServer = () => {
  if (server) { server.kill('SIGTERM'); server = null; }
};
const startServer = async (dir, serve, extraEnv = {}) => {
  stopServer();
  const env = {
    ...process.env,
    ...extraEnv,
    // A test world is keyless by design: its news and timetables are the
    // same on every run. A real key on this machine (or in the repo's
    // .env, which the server reads on its own) would fetch live data
    // instead. Empty counts as no key, and a value already set is one
    // the .env loader leaves alone.
    BINGYAN_API_KEY: '',
    BINGYAN_API_KEY_PUBLIC_READ: '',
    DATA_DIR: dir,
    PORT: String(PORT),
    ...(serve === 'dist' ? { DIST_DIR: `${ROOT}dist/client` } : {}),
  };
  server = spawn('node', ['src/server/src/index.ts'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'ignore'] });
  for (let i = 0; i < 60; i++) {
    const res = await fetch(`${BASE}/api/health`).then((r) => r.ok).catch(() => false);
    if (res) return;
    await sleep(100);
  }
  throw new Error('the server did not come up');
};

const results = [];
for (const suite of list) {
  const label = suite.name;
  if (suite.build) {
    const built = spawnSync('npm', ['run', 'build'], { cwd: ROOT, encoding: 'utf8' });
    if (built.status !== 0) {
      results.push({ label, ok: false, out: `build failed:\n${built.stdout}\n${built.stderr}` });
      continue;
    }
  }
  if (suite.kind === 'unit') {
    const tsc = spawnSync('npx', ['tsc', '--noEmit'], { cwd: ROOT, encoding: 'utf8' });
    if (tsc.status !== 0) {
      results.push({ label, ok: false, out: `tsc failed:\n${tsc.stdout}` });
      continue;
    }
    const run = spawnSync('node', suite.argv, { cwd: ROOT, encoding: 'utf8' });
    results.push({ label, ok: run.status === 0, out: run.stdout + run.stderr });
    continue;
  }
  // server suites: a fresh world every time
  const dir = `${WORK}/${suite.name}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // The suite's env belongs to both worlds: ADMIN_* matters to the
  // server (it makes that username admin at register) and to the script.
  const suiteEnv = { ...process.env, ...(suite.env ?? {}) };
  try {
    if (suite.serve === 'dist') await startServer(dir, 'dist', suiteEnv);
    else await startServer(dir, undefined, suiteEnv);
    const run = spawnSync('node', suite.argv, {
      cwd: ROOT, encoding: 'utf8',
      env: { ...suiteEnv, BASE_URL: BASE, PREVIEW_URL: `${BASE}/?e2e` },
    });
    results.push({ label, ok: run.status === 0, out: run.stdout + run.stderr });
  } catch (e) {
    results.push({ label, ok: false, out: String(e) });
  } finally {
    stopServer();
  }
}
stopServer();

let failed = 0;
for (const r of results) {
  console.log(`\n=== ${r.label}: ${r.ok ? 'PASS' : 'FAIL'}`);
  const lines = r.out.trim().split('\n');
  const interesting = lines.filter((l) => !/WebSocket|ECONNREFUSED|^\s*at |node:internal/.test(l));
  console.log(interesting.slice(-14).join('\n'));
  if (!r.ok) failed++;
}
console.log(`\n${results.length - failed}/${results.length} suites passed`);
process.exit(failed ? 1 : 0);
