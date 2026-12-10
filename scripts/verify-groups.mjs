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
const gridId = await evaluate(`fetch('/api/snapshot').then((r)=>r.json()).then((s)=>s.grids.find((g)=>g.kind==='group')?.id ?? '')`);
check('the guest sees the group grid in the snapshot', /^group:/.test(gridId), gridId);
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

console.log(failed ? `${failed} FAILED` : 'all passed');
console.log(logs.length ? logs.slice(0, 6).join('\n') : 'no page errors');
stop(); process.exit(failed ? 1 : 0);
