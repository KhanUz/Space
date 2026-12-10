// verify-m4: the M4 acceptance check (PLAN.md "Done when").
// A creates a group and invites B; B accepts via code; B posts to the
// group grid; A receives it live; an anonymous socket and a non-member C
// receive nothing (C's snapshot shows only a locked outline).

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3199';
const { io } = await import('socket.io-client');

function api(path, { method = 'GET', body, cookie } = {}) {
  return fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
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

/* --- three accounts --- */
const mk = async (base) => {
  const res = await api('/api/auth/register', { method: 'POST', body: { username: uname(base), pin: '1234', displayName: base.toUpperCase() } });
  return {
    cookie: (res.headers.get('set-cookie') ?? '').split(';')[0],
    user: (await res.json()).user,
  };
};
const A = await mk('m4a');
const B = await mk('m4b');
const C = await mk('m4c');
check('three accounts', Boolean(A.user?.id && B.user?.id && C.user?.id));

/* --- sockets, all authed --- */
const sock = (cookie) => {
  const s = io(BASE, { forceNew: true });
  return new Promise((resolve) => {
    s.on('connect', () => { s.emit('auth', { token: cookie.split('=')[1] }); resolve(s); });
  });
};
const sA = await sock(A.cookie);
const sB = await sock(B.cookie);
const sC = await sock(C.cookie);
const sAnon = await new Promise((resolve) => {
  const s = io(BASE, { forceNew: true });
  s.on('connect', () => resolve(s));
});

const seen = { a: [], b: [], c: [], anon: [] };
sA.on('card:created', (c) => seen.a.push(c));
sB.on('card:created', (c) => seen.b.push(c));
sC.on('card:created', (c) => seen.c.push(c));
sAnon.on('card:created', (c) => seen.anon.push(c));

/* --- A creates a group, gets an invite code --- */
const created = await (await api('/api/groups', { method: 'POST', cookie: A.cookie, body: { name: 'm4 crew' } })).json();
const code = created.inviteCode;
check('A creates group with invite code', Boolean(code), JSON.stringify(created).slice(0, 90));

/* --- B accepts; the invite is reusable (idempotent join) --- */
const acc = await api('/api/invitations/accept', { method: 'POST', cookie: B.cookie, body: { code } });
check('B accepts invite', acc.status === 200, String(acc.status));

/* --- C never gets the code; anonymous cannot accept one at all --- */
const anonTry = await fetch(`${BASE}/api/invitations/accept`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }),
});
check('anonymous cannot accept an invite', anonTry.status !== 200, String(anonTry.status));

/* --- everyone joins the grids they may see --- */
const snapA = await (await api('/api/snapshot', { cookie: A.cookie })).json();
const gridA = snapA.grids.find((g) => g.id === created.gridId);
check('A sees its group grid', Boolean(gridA), gridA?.id ?? 'none');
check('A is owner of the grid', gridA?.role === 'owner');

const snapC = await (await api('/api/snapshot', { cookie: C.cookie })).json();
const gridC = snapC.grids.find((g) => g.groupId === gridA?.groupId);
check('non-member C sees no group cells', !gridC || !gridC.visible || gridC.role === 'view');

sA.emit('join', { gridIds: gridA ? [gridA.id] : [] });
sB.emit('join', { gridIds: gridA ? [gridA.id] : [] });
sC.emit('join', { gridIds: gridA ? [gridA.id] : [] });
sAnon.emit('join', { gridIds: gridA ? [gridA.id] : [] });
await sleep(300);

/* --- B posts to the group grid --- */
const gx = gridA ? gridA.originX + 1 : 0;
const gy = gridA ? gridA.originY + 1 : 0;
const post = await api('/api/cards', {
  method: 'POST', cookie: B.cookie,
  body: { gridId: gridA?.id, cx: gx, cy: gy, wCells: 1, hCells: 1, kind: 'note', payload: { title: 'from B', body: 'hi team' } },
});
const card = (await post.json()).card;
check('B posts to the group grid', post.status === 200 && Boolean(card?.id), String(post.status));

await sleep(600);
check('A receives the card live', seen.a.some((c) => c.id === card?.id));
check('C receives nothing live', !seen.c.some((c) => c.id === card?.id), `${seen.c.length} seen`);
check('anonymous receives nothing live', !seen.anon.some((c) => c.id === card?.id), `${seen.anon.length} seen`);

/* --- C's snapshot has no cards from the group grid --- */
const snapC2 = await (await api('/api/snapshot', { cookie: C.cookie })).json();
check("C's snapshot has no group cards", !snapC2.cards.some((c) => c.gridId === gridA?.id));

/* --- B's snapshot has them --- */
const snapB2 = await (await api('/api/snapshot', { cookie: B.cookie })).json();
check("member B's snapshot has group cards", snapB2.cards.some((c) => c.gridId === gridA?.id));

for (const s of [sA, sB, sC, sAnon]) s.disconnect();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
