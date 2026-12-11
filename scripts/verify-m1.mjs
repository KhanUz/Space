// verify-m1: the M1 acceptance check (PLAN.md M5 "Done when").
// Registers two users over HTTP, opens two sockets, checks that a card
// posted to the public grid reaches both, that a card in a private home
// grid reaches nobody else, and that live updates arrive within a second.

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3199';

const { io } = await import('socket.io-client');

function api(path, { method = 'GET', body, cookie } = {}) {
  return fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

/* --- register two users, fresh names every run --- */
// A is the admin: the public wall is admin-only (PLAN 6.9), and the
// server grants admin to the name in ADMIN_USERNAME at registration.
// A reused data dir has the accounts already: sign in instead.
const a = await api('/api/auth/register', { method: 'POST', body: { username: 'alice', pin: '1234', displayName: 'Alice' } });
const cookieA = (a.headers.get('set-cookie') ?? '').split(';')[0];
const userA = (await a.json()).user;
const b = await api('/api/auth/register', { method: 'POST', body: { username: 'bob', pin: '5678', displayName: 'Bob' } });
const cookieB = (b.headers.get('set-cookie') ?? '').split(';')[0];
const userB = (await b.json()).user;

check('register two users', Boolean(userA?.id && userB?.id));

/* --- sockets --- */
const socketA = io(BASE);
const socketB = io(BASE);
await new Promise((r) => { socketA.on('connect', r); });
await new Promise((r) => { socketB.on('connect', r); });

const tokenA = cookieA.split('=')[1];
socketA.emit('auth', { token: tokenA });
socketB.emit('auth', { token: (cookieB.split('=')[1]) });

const seen = { a: [], b: [] };
socketA.on('card:created', (c) => seen.a.push(c));
socketB.on('card:created', (c) => seen.b.push(c));

socketA.emit('join', { gridIds: ['grid:public'] });
socketB.emit('join', { gridIds: ['grid:public'] });
await sleep(300);

/* --- public post reaches both (random spot: the grid keeps old cards) --- */
const pub = await api('/api/cards', {
  method: 'POST', cookie: cookieA,
  body: {
    cx: -5 - Math.floor(Math.random() * 500),
    cy: -3 - Math.floor(Math.random() * 500),
    wCells: 1, hCells: 1, kind: 'note', payload: { title: 'hi', body: 'public note' },
  },
});
const pubCard = (await pub.json()).card;
check('A posts to public grid', Boolean(pubCard?.id), pub.status === 403 ? '403' : '');

await sleep(500);
check('B receives public card live', seen.b.some((c) => c.id === pubCard?.id), `${seen.b.length} cards seen`);
check('A receives own card echo', seen.a.some((c) => c.id === pubCard?.id));

/* --- home post stays private (random spot inside the 8x8 home grid) --- */
seen.b.length = 0;
const home = await api('/api/cards', {
  method: 'POST', cookie: cookieA,
  body: {
    gridId: userA.gridId,
    cx: userA.home.x + 2 + Math.floor(Math.random() * 4),
    cy: userA.home.y + 2 + Math.floor(Math.random() * 2),
    wCells: 2, hCells: 1, kind: 'note', payload: { title: 'private', body: 'secret' },
  },
});
const homeCard = (await home.json()).card;
check('A posts to home grid', Boolean(homeCard?.id), home.status === 403 ? '403' : '');

await sleep(500);
check('B receives nothing from A home', !seen.b.some((c) => c.id === homeCard?.id));

/* --- B's snapshot excludes A's home --- */
const snapB = await (await api('/api/snapshot', { cookie: cookieB })).json();
const bSeesAHome = snapB.cards.some((c) => c.gridId === userA.gridId);
check("B's snapshot excludes A's home cards", !bSeesAHome);

/* --- expiry clamp enforced --- */
const bad = await api('/api/cards', {
  method: 'POST', cookie: cookieA,
  body: { cx: -4, cy: -3, wCells: 1, hCells: 1, kind: 'note', payload: {}, expiresInSeconds: 5 },
});
check('expiry below 60s rejected', bad.status === 400);

/* --- anonymous cannot post --- */
const anon = await api('/api/cards', {
  method: 'POST',
  body: { cx: 9, cy: 9, wCells: 1, hCells: 1, kind: 'note', payload: {} },
});
check('anonymous cannot post', anon.status === 401);

/* --- HTML sanitization on the server (post in a free home cell) --- */
const hx = userA.home.x + 5, hy = userA.home.y + 5;
const dirty = await api('/api/cards', {
  method: 'POST', cookie: cookieA,
  body: { gridId: userA.gridId, cx: hx, cy: hy, wCells: 1, hCells: 1, kind: 'note', payload: {},
    html: '<p onclick="x()">a</p><script>1</script><img src="https://evil.example/x.png">' },
});
const dirtyCard = (await dirty.json()).card;
check('server sanitizes stored HTML', dirtyCard && !/<script|onclick|evil\.example/.test(dirtyCard.html ?? ''), JSON.stringify(dirtyCard?.html ?? ''));

/* --- overlapping card rejected: post on the same cells again --- */
const dup = await api('/api/cards', {
  method: 'POST', cookie: cookieA,
  body: { gridId: userA.gridId, cx: hx, cy: hy, wCells: 1, hCells: 1, kind: 'note', payload: {} },
});
check('overlapping placement rejected', dup.status === 409, `status was ${dup.status}`);

socketA.disconnect();
socketB.disconnect();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
