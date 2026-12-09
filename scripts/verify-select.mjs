// The select tool, used through the page only: click a cell, drag over
// cells, type a size, and put HTML into the selection as one card.
//
//   npm run dev &
//   node scripts/verify-select.mjs
//
// Or against a build:  PREVIEW_URL=http://localhost:4173/ node scripts/verify-select.mjs
// Needs Chrome (google-chrome-stable). Each run uses its own profile.
import { launch } from './cdp-lib.mjs';

const PAGE = process.env.PREVIEW_URL ?? 'http://localhost:5173/';
const { send, evaluate, onEvent, wait, frames, stop } = await launch({ width: 1400, height: 900 });
const logs = [];
onEvent((m) => {
  if (m.method === 'Runtime.exceptionThrown') logs.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
});
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`);
  if (!ok) failed++;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: PAGE });
const ready = async () => {
  for (let i = 0; i < 80; i++) { if (await evaluate(`!!document.getElementById('hud-panel')`)) break; await wait(100); }
};
await ready();
// A fresh wall without the demo cards, so every cell the test uses is free.
await evaluate(`(() => {
  const b = document.querySelector('#welcome .welcome__start'); if (b) b.click();
  localStorage.setItem('todaywall.layout.private', JSON.stringify([
    { id: 'keep', kind: 'note', label: 'kept', cx: 0, cy: 2, wCells: 1, hCells: 1, data: { title: 'kept', body: 'still here' } },
  ]));
  return true;
 })()`);
await send('Page.navigate', { url: PAGE });
await ready();
await wait(800);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
await evaluate(`document.getElementById('hud-select').click(); true`);
await frames(10);

const target = () => evaluate(`document.getElementById('hud-target').textContent`);
const stored = () => evaluate(`JSON.parse(localStorage.getItem('todaywall.layout.private') ?? '[]').map((c) => [c.cx, c.cy, c.wCells, c.hCells, c.html ?? c.kind].join(' '))`);

// A cell's centre on screen. The camera looks at the origin, the corner
// of cell (0, 0), which is the centre of the window; a cell is 161.8 by
// 100 world units at zoom 1. The test stays in columns -4 to -1, the
// part of the wall that is clear of the panel on the right.
const centre = async (cx, cy) => evaluate(`(() => {
  const r = document.getElementById('wall').getBoundingClientRect();
  return { x: r.left + r.width / 2 + (${cx} + 0.5) * 161.8, y: r.top + r.height / 2 + (${cy} + 0.5) * 100 };
})()`);
const mouse = (type, x, y) =>
  send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
const drag = async (a, b) => {
  await mouse('mousePressed', a.x, a.y);
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8);
  await mouse('mouseReleased', b.x, b.y);
  await wait(200);
};

// 1. One click selects one cell.
let p = await centre(-4, 2);
await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y);
await wait(250);
let t = await target();
check('a click selects one cell', t === '1 × 1 at (-4, 2)', t);

// 2. A drag from (0,2) to (2,3) selects 3 by 2 cells.
await drag(await centre(-4, 2), await centre(-2, 3));
t = await target();
check('a drag gives 3 × 2', t === '3 × 2 at (-4, 2)', t);

// 3. Escape clears it.
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await wait(200);
t = await target();
check('Escape clears the selection', t === 'nothing selected', t);

// 4. Typing a size keeps the top-left corner: 2 by 1 from a click on (4,2).
p = await centre(-4, 3);
await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y);
await wait(200);
await evaluate(`(() => { for (const [id, v] of [['hud-cols', '2'], ['hud-rows', '1']]) { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); } return true; })()`);
await wait(250);
t = await target();
check('a typed size is 2 × 1', t === '2 × 1 at (-4, 3)', t);

// 5. A size over the limit is cut to 10 by 5.
await evaluate(`(() => { for (const [id, v] of [['hud-cols', '12'], ['hud-rows', '9']]) { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); } return true; })()`);
await wait(250);
t = await target();
check('an oversized size is cut to 10 × 5', t === '10 × 5 at (-4, 3)', t);

// 6. HTML becomes one card of the selection's size.
await drag(await centre(-4, 3), await centre(-2, 4));
await evaluate(`(() => { const i = document.getElementById('hud-html'); i.value = '<h3>Three by two</h3><p>injected</p>'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await wait(150);
await evaluate(`document.getElementById('hud-put').click(); true`);
await frames(12);
let cards = await stored();
check('HTML becomes one 3 × 2 card', cards.includes('-4 3 3 2 <h3>Three by two</h3><p>injected</p>'), JSON.stringify(cards));
check('the card that was there is kept', cards.includes('0 2 1 1 note'), JSON.stringify(cards));

// 7. The new card is on the wall and takes a click where it is drawn.
p = await centre(-3, 3);
const hit = await evaluate(`(() => { const el = document.elementFromPoint(${p.x}, ${p.y}); return el ? (el.closest('.card')?.textContent ?? el.id ?? el.tagName) : 'nothing'; })()`);
check('the new card is drawn where it was put', /Three by two/.test(hit), hit);

// 8. It survives a reload.
await send('Page.navigate', { url: PAGE });
await ready();
await wait(800);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
cards = await stored();
check('the card survives a reload', cards.includes('-4 3 3 2 <h3>Three by two</h3><p>injected</p>'), JSON.stringify(cards));

// 9. The move tool pans instead of selecting. The grid belongs to the
// wall, so a pan moves its lines: a strip of the wall is compared before
// and after the drag.
await evaluate(`document.getElementById('hud-move').click(); true`);
await frames(6);
const strip = async () => {
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 20, y: 560, width: 300, height: 40, scale: 1 } });
  return Buffer.from(data, 'base64').toString('base64');
};
const before = await strip();
const a = await centre(-2, -1);
const b = { x: a.x - 120, y: a.y + 60 };
await drag(a, b);
await frames(10);
const after = await strip();
t = await target();
check('the move tool pans and selects nothing', before !== after && t === 'nothing selected', `${t} · ${before === after ? 'the wall did not move' : 'moved'}`);

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(0);
