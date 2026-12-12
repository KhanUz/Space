// verify-auth: the dock's account popover and admin reports panel,
// clicked the way a visitor would, against a real server.
//
//   npm run build
//   DATA_DIR=/tmp/... PORT=3199 ADMIN_USERNAME=alice node src/server/src/index.ts &
//   ADMIN_HERE=alice node scripts/verify-auth.mjs
//
// Checkpoints (PLAN.md M5 "accounts UI"):
//   register    — name + PIN makes an account and lights the display name
//   sign in     — an existing account signs back in
//   sign out    — the session ends and the button reads "sign in" again
//   ownership   — a card posted while signed in carries its owner
//   reports     — an admin sees the open report and hides/restores the card
//   own wall    — the page reloads signed in as the admin, and a new
//                 account that signs in after does not get the admin's wall
import { writeFileSync } from 'node:fs';
import { launch } from './cdp-lib.mjs';

const PAGE = (process.env.PREVIEW_URL ?? 'http://127.0.0.1:3199/').replace('?e2e', '');
const ADMIN_NAME = process.env.ADMIN_HERE ?? 'alice';
const USER = `vic${Math.floor(Math.random() * 1e6)}`;

const { send, evaluate, onEvent, wait, frames, setMode, stop } = await launch({ width: 1280, height: 800 });
const logs = [];
onEvent((m) => {
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push('LOG ' + m.params.entry.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('CON ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
});
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`); if (!ok) failed++; };
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(new URL(`../dist/verify-${name}.png`, import.meta.url), Buffer.from(data, 'base64')); };

// Bot the button the way a visitor does: open the popover, fill, click.
const openAccount = async () => {
  await evaluate(`document.getElementById('dock-account').click(); true`);
  await frames(4);
};
const fill = async (name, pin, display) => {
  await evaluate(`(()=>{
    const set=(id,v)=>{const el=document.getElementById(id);el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));};
    set('account-name','${name}'); set('account-pin','${pin}'); set('account-display','${display}');
  })(); true`);
};
const accountButton = () => evaluate(`document.getElementById('dock-account').textContent`);
const note = () => evaluate(`document.getElementById('account-note')?.textContent ?? ''`);

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1200);

check('the account button reads sign in when anonymous', (await accountButton()) === 'sign in', await accountButton());
check('the reports button stays hidden when anonymous', await evaluate(`document.getElementById('dock-admin').hidden`));

/* --- register --- */
await openAccount();
await fill(USER, '1234', 'Visitor V');
await evaluate(`document.getElementById('account-register').click(); true`);
for (let i = 0; i < 30; i++) { const n = await note(); if (n && n !== 'making the wall…') break; await wait(200); }
check('registering lights the display name on the button', (await accountButton()) === 'Visitor V', await accountButton());

/* --- a signed-in post owns its card --- */
// The session cookie is the browser's own; the POST carries it.
const made = await evaluate(`(async () => {
  // The public wall is admin-only now (PLAN 6.9), so ownership is
  // checked on the visitor's own home wall, which answers to them.
  const me = await fetch('/api/me').then((r) => r.json());
  const home = me.user?.gridId;
  const h0 = me.user?.home ?? { x: 0, y: 0 };
  const res = await fetch('/api/cards', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ gridId: home, cx: h0.x + Math.floor(Math.random() * 6), cy: h0.y + Math.floor(Math.random() * 6), wCells: 1, hCells: 1, kind: 'note', payload: { title: 'owned note' } }),
  });
  const body = await res.json();
  return res.status + '|' + (body.card?.id ?? '') + '|' + (body.card?.authorId ?? '');
})()`);
const [postStatus, cardId2, ownerId] = String(made).split('|');
check('the signed-in post is accepted', postStatus === '200' || postStatus === '201', made);
check('the posted card carries its owner', Boolean(cardId2) && Boolean(ownerId), made);

/* --- sign out, sign back in --- */
await openAccount();
await evaluate(`document.getElementById('account-signout').click(); true`);
await frames(8);
check('signing out returns the button to sign in', (await accountButton()) === 'sign in', await accountButton());
await fill(USER, '1234', 'Visitor V');
await evaluate(`document.getElementById('account-signin').click(); true`);
for (let i = 0; i < 30; i++) { const n = await note(); if (n && n !== 'signing in…') break; await wait(200); }
check('signing back in lights the name again', (await accountButton()) === 'Visitor V', await accountButton());

/* --- the admin loop through the panel --- */
// The visitor reports a card; the admin signs in on a fresh page and works it.
const cardId = cardId2;
// The visitor reports their own card first, then steps aside.
const reportOk = await evaluate(`fetch('/api/reports',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cardId:'${cardId}',reason:'verify-auth'})}).then((r)=>r.status)`);
check('the report is accepted', reportOk === 200 || reportOk === 201, String(reportOk));

// Reload first: a signed-out page may still hold cells focused; the
// admin signs in on a fresh page the way they would arrive.
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(800);
await openAccount();
await fill(ADMIN_NAME, '1234', 'Admin');
// Fresh dir: 'alice' may not exist yet — register first (the server's
// ADMIN_USERNAME path makes that account admin), then the session is live.
await evaluate(`document.getElementById('account-register').click(); true`);
for (let i = 0; i < 30; i++) { const n = await note(); if (n && n !== 'making the wall…') break; await wait(200); }
if ((await accountButton()) === 'sign in') {
  await evaluate(`document.getElementById('account-signin').click(); true`);
  for (let i = 0; i < 30; i++) { const n = await note(); if (n && n !== 'signing in…') break; await wait(200); }
}
const adminButton = await accountButton();
check('the admin signs in', adminButton !== 'sign in' && adminButton.length > 0, adminButton);
check('the reports button shows for the admin', await evaluate(`!document.getElementById('dock-admin').hidden`));
await evaluate(`document.getElementById('dock-admin').click(); true`);
for (let i = 0; i < 30; i++) { const n = await evaluate(`document.querySelector('.admin .account__note')?.textContent ?? ''`); if (n && n !== 'loading…') break; await wait(200); }
const rowText = await evaluate(`document.querySelector('.admin__row')?.textContent ?? ''`);
check('the panel lists the open report', rowText.includes('verify-auth'), rowText.slice(0, 90));
const hiddenBefore = await evaluate(`document.querySelector('.admin__row').textContent.includes('restore')`);
await evaluate(`document.querySelector('.admin__act').click(); true`);
await frames(10);
const hiddenAfter = await evaluate(`document.querySelector('.admin__row').textContent.includes('restore')`);
check('hiding flips the row to restore', hiddenBefore === false && hiddenAfter === true, `before ${hiddenBefore}, after ${hiddenAfter}`);
const actText = await evaluate(`document.querySelector('.admin__act').textContent`);
check('the button flips to restore', actText === 'restore', actText);
await evaluate(`document.querySelector('.admin__act').click(); true`);
await frames(10);
const backAgain = await evaluate(`document.querySelector('.admin__row').textContent.includes('restore')`);
check('restoring flips the row to hide', backAgain === false, String(backAgain));
await shot('auth-admin');

/* --- two accounts on one machine keep their own walls --- */
// The admin adds a card to the personal wall and the page is reloaded
// while they are still signed in. Then the visitor signs in: the wall
// they open must not be the admin's.
const goPrivate = async () => { await evaluate(`document.getElementById('hud-private').click(); true`); await frames(20); };
const cardsOnWall = () => evaluate(`document.querySelectorAll('#wall .card').length`);
// A fresh page, as the admin would open it again (no popover open).
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1200);
await evaluate(`document.querySelector('#welcome .welcome__start')?.click(); true`);
await goPrivate();
await setMode('edit');
await wait(300);
const wallBefore = await cardsOnWall();
const steps = await evaluate(`(() => { const r = document.getElementById('wall').getBoundingClientRect(); return { x: r.left + r.width / 2 + (-4 + 0.5) * 161.8, y: r.top + r.height / 2 + (3 + 0.5) * 100 }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: steps.x, y: steps.y });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: steps.x, y: steps.y, button: 'right', buttons: 2, clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: steps.x, y: steps.y, button: 'right', buttons: 0, clickCount: 1 });
await wait(300);
const menuOpen = await evaluate(`!!document.querySelector('.cell-menu [data-act="edit"]')`);
if (menuOpen) await evaluate(`document.querySelector('.cell-menu [data-act="edit"]').click(); true`);
await frames(4);
const windowOpen = await evaluate(`!!document.querySelector('#edit-window .edit-shader[data-name="clock"]')`);
if (windowOpen) {
  await evaluate(`document.querySelector('#edit-window .edit-shader[data-name="clock"]').click(); true`);
  await evaluate(`document.getElementById('edit-put').click(); true`);
  await frames(20);
  await wait(1500); // longer than the shelf push's debounce
}
const adminWall = await cardsOnWall();
check('the admin added a card to the personal wall', adminWall === wallBefore + 1, `${wallBefore} before, ${adminWall} after; cell menu ${menuOpen}, edit window ${windowOpen}`);

await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1200);
await evaluate(`document.querySelector('#welcome .welcome__start')?.click(); true`);
check('after the reload the admin is still signed in', (await accountButton()) !== 'sign in', await accountButton());
await openAccount();
await evaluate(`document.getElementById('account-signout').click(); true`);
for (let i = 0; i < 40; i++) { if ((await accountButton()) === 'sign in') break; await wait(200); }
await wait(600);
// A brand-new account: its wall on the server is still empty, which is
// the case in which the wall on screen used to be kept as its own.
const FRESH = `fresh${Math.floor(Math.random() * 1e6)}`;
await fill(FRESH, '1234', 'Fresh F');
await evaluate(`document.getElementById('account-register').click(); true`);
for (let i = 0; i < 30; i++) { const n = await note(); if (n && n !== 'making the wall…') break; await wait(200); }
await wait(800);
check('a new account signs in', (await accountButton()) === 'Fresh F', await accountButton());
await goPrivate();
await frames(20);
const visitorWall = await cardsOnWall();
check('a new account does not get the admin wall', visitorWall === wallBefore, `${visitorWall} cards on the new account's wall, ${adminWall} on the admin's (it started from ${wallBefore})`);

console.log(failed ? `${failed} FAILED` : 'all passed');
console.log(logs.length ? logs.slice(0, 6).join('\n') : 'no page errors');
stop(); process.exit(failed ? 1 : 0);
