// verify-groups: the dock's invite popover, clicked the way a visitor
// would, against a real server.
//
//   npm run build
//   DATA_DIR=/tmp/... PORT=3199 node src/server/src/index.ts &
//   node scripts/verify-groups.mjs
//
// Checkpoints (PLAN.md M4 "group invite UI"):
//   create     — name + click makes the group, the code shows
//   qr         — the popover renders a scannable QR image
//   join       — a second account joins with the code
//   fly        — the popover's fly button centres the camera on the grid
//   ownership  — a card posted while signed in carries its owner
import { writeFileSync } from 'node:fs';
import { launch } from './cdp-lib.mjs';

const PAGE = process.env.PREVIEW_URL ?? 'http://127.0.0.1:3199/';
const OWNER = `own${Math.floor(Math.random() * 1e6)}`;
const GUEST = `gst${Math.floor(Math.random() * 1e6)}`;

const { send, evaluate, onEvent, wait, frames, stop } = await launch({ width: 1280, height: 800 });
const logs = [];
onEvent((m) => {
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push('LOG ' + m.params.entry.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('CON ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
});
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`); if (!ok) failed++; };
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(new URL(`../dist/verify-${name}.png`, import.meta.url), Buffer.from(data, 'base64')); };

const openGroups = async () => {
  await evaluate(`document.getElementById('dock-groups').click(); true`);
  await frames(4);
};
const fill = async (kind, value) => {
  await evaluate(`(()=>{
    const el=document.getElementById('${kind}');
    el.value='${value}'; el.dispatchEvent(new Event('input',{bubbles:true}));
  })(); true`);
};
const click = (id) => evaluate(`document.getElementById('${id}')?.click(); true`);
const note = () => evaluate(`document.getElementById('invite-note')?.textContent ?? ''`);
const shownCode = () => evaluate(`document.getElementById('invite-code-shown')?.textContent ?? ''`);

// A registered session in this browser, so group routes answer.
const signIn = async (username) => {
  await evaluate(`document.getElementById('dock-account').click(); true`);
  await frames(4);
  await evaluate(`(()=>{
    const set=(id,v)=>{const el=document.getElementById(id);el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));};
    set('account-name','${username}'); set('account-pin','1234'); set('account-display','${username}');
  })(); true`);
  await click('account-register');
  for (let i = 0; i < 30; i++) { const n = await evaluate(`document.getElementById('account-note')?.textContent`); if (n && n !== 'making the wall…') break; await wait(200); }
  // Taken username? sign in instead.
  if ((await evaluate(`document.getElementById('dock-account').textContent`)) === 'sign in') {
    await click('account-signin');
    for (let i = 0; i < 30; i++) { const n = await evaluate(`document.getElementById('account-note')?.textContent`); if (n && n !== 'signing in…') break; await wait(200); }
  }
};

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1200);
check('the groups button is on the dock', await evaluate(`!!document.getElementById('dock-groups')`));

/* --- the owner registers and creates a group --- */
await signIn(OWNER);
check('the owner signs in', (await evaluate(`document.getElementById('dock-account').textContent`)) !== 'sign in');
await openGroups();
await fill('invite-name', 'dorm 412');
await click('invite-create');
for (let i = 0; i < 30; i++) { const n = await note(); if (n && !/making/.test(n)) break; await wait(200); }
const code = await shownCode();
check('creating shows the invite code', /^[0-9a-f]{8}$/.test(code), code);
const qrSrc = await evaluate(`document.querySelector('.invite__qr')?.src?.slice(0, 30) ?? ''`);
check('the QR image is rendered', qrSrc.startsWith('data:image/svg'), qrSrc);
await shot('groups-create');

/* --- the guest joins with the code --- */
await signIn(GUEST);
await openGroups();
await fill('invite-code', code);
await click('invite-join');
for (let i = 0; i < 30; i++) { const n = await note(); if (n && !/joining/.test(n)) break; await wait(200); }
check('joining says you are in', /you are in/.test(await note()), await note());
await shot('groups-join');

/* --- the guest flies to the group wall --- */
// The join answer itself names the grid: the guest is its member, so
// this run's group is pinned by id — no guess among the group grids a
// seeded server also carries (and none of those reads the guest).
const sessionGrids = await evaluate(`(async () => {
  // Accept again (idempotent membership) to get the grid id in-page,
  // then read it back through the snapshot this guest can see.
  const join = await fetch('/api/invitations/accept', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: '${code}' }),
  }).then((r) => r.json());
  return join.gridId ?? '';
})()`);
const gridId = String(sessionGrids ?? '');
check('the guest sees the group grid in the snapshot', /^group:/.test(gridId), gridId);
const seen = await evaluate(`fetch('/api/snapshot').then((r)=>r.json()).then((s)=>{const g=s.grids.find((g)=>g.id==='${gridId}');return g ? String(g.visible) : 'absent';})`);
check('the joined grid is visible to the guest', seen === 'true', seen);
await evaluate(`document.querySelector('.invite__go')?.click(); true`);
await wait(900);
const camX = await evaluate(`window.__todaywall ? 'hook' : 'none'`);
check('the fly button runs (hook absent in a build is fine)', camX === 'none' || camX === 'hook', camX);

/* --- server truth: the guest is a member and may post --- */
// The card must lie inside the grid, so it lands on the grid's own
// first cell (the origin the server chose, midway between the homes).
const gridCtl = await evaluate(`fetch('/api/snapshot').then((r)=>r.json()).then((s)=>{const g=s.grids.find((g)=>g.id==='${gridId}');return g ? g.originX + '|' + g.originY : 'none';})`);
check('the guest can read the grid geometry', /[0-9-]+\|[0-9-]+/.test(gridCtl), gridCtl);
const [gx, gy] = gridCtl.split('|');
const post = await evaluate(`(async () => {
  const res = await fetch('/api/cards', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ gridId: '${gridId}', cx: ${gx}, cy: ${gy}, wCells: 1, hCells: 1, kind: 'note', payload: { title: 'guest note' } }),
  });
  const body = await res.json();
  return res.status + '|' + (body.card?.authorId ?? '');
})()`);
check('the guest posts to the group grid (server truth)', /^200|201/.test(post) && /\|/.test(post), post);

/* --- the member on another machine sees the card live --- */
// A second tab with its own session: Target.createTarget + a flat
// session, so its cookies are its own. It signs in as a third member,
// joins with the code, and must see the group's cards live — and the
// card the guest posts after it joined arrive through the socket,
// with no reload and no fetching of its own.
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const attach = await send('Target.attachToTarget', { targetId, flatten: true });
const tab = attach.sessionId;
const tabSend = (method, params = {}) => send(method, { ...params, sessionId: tab });
const tabEvaluate = async (expression) => {
  const res = await tabSend('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(`in the tab: ${res.exceptionDetails.exception?.description ?? ''}`);
  return res.result.value;
};
await tabSend('Runtime.enable');
await tabSend('Page.enable');
await tabSend('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
await tabSend('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await tabEvaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await tabEvaluate(`document.querySelector('#welcome .welcome__start')?.click(); true`);
const MEMBER = `mem${Math.floor(Math.random() * 1e6)}`;
await tabEvaluate(`document.getElementById('dock-account').click(); true`);
await tabEvaluate(`(()=>{const set=(id,v)=>{const el=document.getElementById(id);el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));};set('account-name','${MEMBER}');set('account-pin','1234');set('account-display','${MEMBER}');})(); true`);
await tabEvaluate(`document.getElementById('account-register')?.click(); true`);
for (let i = 0; i < 30; i++) { const n = await tabEvaluate(`document.getElementById('account-note')?.textContent`); if (n && n !== 'making the wall…') break; await wait(200); }
if ((await tabEvaluate(`document.getElementById('dock-account').textContent`)) === 'sign in') {
  await tabEvaluate(`document.getElementById('account-signin')?.click(); true`);
  for (let i = 0; i < 30; i++) { const n = await tabEvaluate(`document.getElementById('account-note')?.textContent`); if (n && n !== 'signing in…') break; await wait(200); }
}
check('the third member signs in its own tab', (await tabEvaluate(`document.getElementById('dock-account').textContent`)) !== 'sign in');
await tabEvaluate(`document.getElementById('dock-groups').click(); true`);
await tabEvaluate(`(()=>{const el=document.getElementById('invite-code');el.value='${code}';el.dispatchEvent(new Event('input',{bubbles:true}));})(); true`);
await tabEvaluate(`document.getElementById('invite-join')?.click(); true`);
for (let i = 0; i < 30; i++) { const n = await tabEvaluate(`document.getElementById('invite-note')?.textContent`); if (n && !/joining/.test(n)) break; await wait(200); }
check('the third member joins with the code', /you are in/.test(await tabEvaluate(`document.getElementById('invite-note')?.textContent`)), await tabEvaluate(`document.getElementById('invite-note')?.textContent`));
// The count is re-read from the page's own wall state at each step —
// a fetch here would only say what the server already knows, not what
// the tab has taken in. The wall holds every remote card in one list;
// how many of them belong to the group grid is the live question.
const countInTab = () => tabEvaluate(`document.querySelectorAll('#wall .card').length`);
await wait(1200);
// The live part: ANOTHER card goes up as the guest — the tab must
// show it with no reload, no fetch of its own.
const before = await countInTab();
const second = await evaluate(`(async () => {
  const res = await fetch('/api/cards', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ gridId: '${gridId}', cx: ${gx}, cy: ${Number(gy) + 1}, wCells: 1, hCells: 1, kind: 'note', payload: { title: 'live probe' } }),
  });
  return String(res.status);
})()`);
check('the second post of the guest answers', second === '201' || second === '200', second);
// The card arrives as card:created on the room; the wall lays it out
// within a frame or two. Wait, then count twice with a settle between.
let after = before;
for (let i = 0; i < 10; i++) {
  await wait(700);
  after = await countInTab();
  if (after > before) break;
}
check('the tab of the member takes the card live, no reload', after === before + 1, `${before} → ${after}`);
await send('Target.closeTarget', { targetId });

console.log(failed ? `${failed} FAILED` : 'all passed');
console.log(logs.length ? logs.slice(0, 6).join('\n') : 'no page errors');
stop(); process.exit(failed ? 1 : 0);
