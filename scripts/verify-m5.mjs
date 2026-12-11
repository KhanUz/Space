// verify-m5: the M5 feed/admin/policy checks (PLAN.md "Done when").
// Exercises the whole admin loop (report → list → hide → unhide), the
// rate-limit 429, the news/demo announcement for the client banner, and
// the schedule endpooint's auth + shape + caching.

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3199';
const { io } = await import('socket.io-client');

function japi(path, { method = 'GET', body, cookie, noCT } = {}) {
  return fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(noCT ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uname = (b) => `${b}${Math.floor(Math.random() * 1e6)}`;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

/* --- accounts --- */
const mk = async (base) => {
  const res = await japi('/api/auth/register', { method: 'POST', body: { username: uname(base), pin: '1234', displayName: base.toUpperCase() } });
  return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0], user: (await res.json()).user };
};
const A = await mk('m5a');
const B = await mk('m5b');
check('accounts', Boolean(A.user?.id && B.user?.id));

/* --- health announces the feed mode for the banner --- */
const health = await (await japi('/api/health')).json();
check('health carries news mode', health.news === 'live' || health.news === 'demo', health.news);

/* --- admin loop --- */
// ADMIN_HERE names the account the server was started with; when it does
// not exist yet (fresh dir, no seed) registering that exact name makes it
// admin via the ADMIN_USERNAME path — same as the demo does.
const ADMIN_NAME = process.env.ADMIN_HERE ?? 'alice';
const adminLogin = await japi('/api/auth/login', { method: 'POST', body: { username: ADMIN_NAME, pin: '1234' } });
let adminCookie = (adminLogin.headers.get('set-cookie') ?? '').split(';')[0];
if (adminLogin.status !== 200) {
  const adminReg = await japi('/api/auth/register', { method: 'POST', body: { username: ADMIN_NAME, pin: '1234', displayName: 'Admin' } });
  adminCookie = (adminReg.headers.get('set-cookie') ?? '').split(';')[0];
}
// The report needs a card the reporter can read, and only homes and
// the (admin-only) public wall exist: A posts the target on their own
// home wall and reports it — the loop is about hiding, not authorship.
const meA = await japi('/api/me', { cookie: A.cookie });
const meABody = (await meA.json()).user ?? {};
const homeA = meABody.gridId;
const hA = meABody.home ?? { x: 0, y: 0 };
const card = await (await japi('/api/cards', { method: 'POST', cookie: A.cookie, body: { gridId: homeA, cx: hA.x + 1, cy: hA.y + 1, wCells: 1, hCells: 1, kind: 'note', payload: { title: 'm5 target' } } })).json();
const cardId = card.card.id;
await japi('/api/reports', { method: 'POST', cookie: A.cookie, body: { cardId, reason: 'm5 test' } });
const list = await japi('/api/admin/reports', { cookie: adminCookie });
const reports = list.status === 200 ? (await list.json()).reports ?? [] : [];
check('admin lists reports', list.status === 200 && reports.some((r) => r.cardId === cardId), `${list.status}, ${reports.length} open`);
const hideRes = await fetch(`${BASE}/api/admin/cards/${cardId}/hide`, { method: 'POST', headers: { cookie: adminCookie } });
await sleep(100);
const ownerSnap0 = await (await japi('/api/snapshot', { cookie: A.cookie })).json();
check('hidden card vanishes for its reader', hideRes.status === 200 && !ownerSnap0.cards.some((c) => c.id === cardId), `hide ${hideRes.status}`);
const unhideRes = await fetch(`${BASE}/api/admin/cards/${cardId}/unhide`, { method: 'POST', headers: { cookie: adminCookie } });
await sleep(100);
// The card lives on A's home wall, so restore is read there, not anon.
const ownerSnap = await (await japi('/api/snapshot', { cookie: A.cookie })).json();
check('unhide restores the card', unhideRes.status === 200 && ownerSnap.cards.some((c) => c.id === cardId), `unhide ${unhideRes.status}`);
const stranger = await japi('/api/admin/reports', { cookie: A.cookie });
check('non-admin refused', stranger.status === 403, String(stranger.status));

/* --- rate limit: POSTs beyond the bucket earn 429 --- */
let seen429 = false;
let first429retry = '';
for (let i = 0; i < 70; i++) {
  const res = await japi('/api/cards', { method: 'POST', cookie: A.cookie, body: { gridId: homeA, cx: hA.x + (i % 7), cy: hA.y + Math.floor(i / 7) % 7, wCells: 1, hCells: 1, kind: 'note', payload: {} } });
  if (res.status === 429) {
    seen429 = true;
    first429retry = res.headers.get('retry-after') ?? '';
    break;
  }
}
check('burst earns 429', seen429, `retry-after ${first429retry}`);

/* --- schedule: auth, shape, caching --- */
const anonSched = await japi('/api/feeds/schedule');
check('schedule needs an account', anonSched.status === 401, String(anonSched.status));
const mine = await (await japi('/api/feeds/schedule', { cookie: A.cookie })).json();
check('schedule answers for a signed-in user', mine.ok === true, JSON.stringify(mine).slice(0, 90));
check('schedule yields no lesson without a synced key', Array.isArray(mine.lessons) && mine.lessons.length === 0, `${(mine.lessons ?? []).length} lessons`);
const mine2 = await (await japi('/api/feeds/schedule', { cookie: A.cookie })).json();
check('second schedule call is served from cache', mine2.cached === true, `fetchedAt ${mine2.fetchedAt ?? 'none'}`);

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
