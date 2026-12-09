// The selection, used through the page only: middle-drag over cells
// picks a rectangle, typing a size keeps its top-left cell, and HTML
// put into it becomes one card of that size.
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
await frames(10);

// Middle button drags: mousePressed with button "middle", moves, release.
const dragMiddle = async (a, b) => {
  await mouse('mousePressed', a.x, a.y, 'middle');
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8, 'middle');
  await mouse('mouseReleased', b.x, b.y, 'middle');
  await wait(200);
};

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
const mouse = (type, x, y, button = 'left') =>
  send('Input.dispatchMouseEvent', {
    type, x, y,
    button,
    buttons: type === 'mouseReleased' ? 0 : button === 'middle' ? 4 : 1,
    clickCount: 1,
  });
const drag = async (a, b) => {
  await mouse('mousePressed', a.x, a.y);
  for (let i = 1; i <= 8; i++) await mouse('mouseMoved', a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8);
  await mouse('mouseReleased', b.x, b.y);
  await wait(200);
};

// 1. A middle-drag from (-4,2) to (-2,3) selects 3 by 2 cells.
let p = await centre(-4, 2);
let q = await centre(-2, 3);
await dragMiddle(p, q);
let t = await target();
check('a middle-drag gives 3 × 2', t === '3 × 2 at (-4, 2)', t);

// 3. Escape clears it.
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await wait(200);
t = await target();
check('Escape clears the selection', t === 'nothing selected', t);

// 4. A left click opens the menu on the cell and selects it.
p = await centre(-4, 3);
await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y);
await wait(250);
t = await target();
check('a left click selects the cell and opens the menu',
  t === '1 × 1 at (-4, 3)' && await evaluate(`!!document.querySelector('.cell-menu')`), t);

// 5. The menu's add list unfolds and a kind makes a card of the full cell.
await evaluate(`(() => { document.querySelector('.cell-menu__head').click(); return true; })()`);
t = await target();
const menuKinds = await evaluate(`document.querySelectorAll('.cell-menu__kind').length`);
check('the menu offers the palette kinds', t === '1 × 1 at (-4, 3)' && menuKinds >= 6, `${t} · ${menuKinds} kinds`);
await evaluate(`(() => { document.querySelector('.cell-menu__kind[data-kind="note"]').click(); return true; })()`);
await frames(6);
let cards = await stored();
check('add from the menu makes a card at the cell', cards.includes('-4 3 1 1 note'), JSON.stringify(cards));

// 6. Escape closed the menu first; a second Escape then clears the selection.
// (Pressing Escape once now closes the menu the click opened.)
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await wait(150);
const menuGone = await evaluate(`!document.querySelector('.cell-menu')`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await wait(150);
t = await target();
check('Escape closes the menu, then clears the selection', menuGone && t === 'nothing selected', `${menuGone} · ${t}`);

// 7. A N × M selection gets a N × M card from the menu (the old bug).
await dragMiddle(await centre(-4, -2), await centre(-2, -1));
// A left click inside the selection keeps it and opens the menu on it.
const insideP = await centre(-3, -1);
await mouse('mousePressed', insideP.x, insideP.y); await mouse('mouseReleased', insideP.x, insideP.y);
await wait(250);
await evaluate(`(() => { document.querySelector('.cell-menu__head').click(); return true; })()`);
await evaluate(`(() => { document.querySelector('.cell-menu__kind[data-kind="note"]').click(); return true; })()`);
await frames(6);
cards = await stored();
check('a 3 × 2 selection gets a 3 × 2 card', cards.includes('-4 -2 3 2 note'), JSON.stringify(cards));

// 8. An oversized typed size is cut to 10 by 5.
p = await centre(-4, 3);
await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y);
await wait(200);
await evaluate(`(() => { for (const [id, v] of [['hud-cols', '12'], ['hud-rows', '9']]) { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); } return true; })()`);
await wait(250);
t = await target();
check('an oversized size is cut to 10 × 5', t === '10 × 5 at (-4, 3)', t);

// 9. HTML becomes one card of the selection's size: a 3 × 2 selection at
// rows -3..-2. It touches the 3 × 2 note from check 7, and placeHtml
// merges every card that covers any cell of the selection into one.
await dragMiddle(await centre(-4, -3), await centre(-2, -2));
await evaluate(`(() => { const i = document.getElementById('hud-html'); i.value = '<h3>Three by two</h3><p>injected</p>'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await wait(150);
await evaluate(`document.getElementById('hud-put').click(); true`);
await frames(12);
cards = await stored();
check('HTML becomes one 3 × 2 card', cards.includes('-4 -3 3 2 <h3>Three by two</h3><p>injected</p>'), JSON.stringify(cards));
check('the card that was there is kept', cards.includes('0 2 1 1 note'), JSON.stringify(cards));

// 10. The new card is on the wall and takes a click where it is drawn.
p = await centre(-3, -2);
const hit = await evaluate(`(() => { const el = document.elementFromPoint(${p.x}, ${p.y}); return el ? (el.closest('.card')?.textContent ?? el.id ?? el.tagName) : 'nothing'; })()`);
check('the new card is drawn where it was put', /Three by two/.test(hit), hit);

// 11. It survives a reload.
await send('Page.navigate', { url: PAGE });
await ready();
await wait(800);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
cards = await stored();
check('the card survives a reload', cards.includes('-4 -3 3 2 <h3>Three by two</h3><p>injected</p>'), JSON.stringify(cards));

// 12. The view action opens a tab with the card fullscreen; the click
// at (-3, -2) lands on the Three-by-two card, 3 cells wide.
p = await centre(-3, -2);
await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y);
await wait(250);
const opened12 = await evaluate(`(() => {
  let url = '';
  const orig = window.open;
  window.open = (u) => { url = String(u); return null; };
  document.querySelector('.cell-menu [data-act="view"]').click();
  window.open = orig;
  return url;
})()`);
check('view asks for a view tab with the card in the URL',
  opened12.includes('?view=%7B') && opened12.includes('%22w%22%3A3'), opened12.slice(0, 120));

// 13. delete clears the selection area: the menu again on the card.
await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y);
await wait(250);
await evaluate(`(() => {
  const b = document.querySelector('.cell-menu [data-act="delete"]'); if (b) b.click();
  return !!b;
})()`);
await frames(6);
cards = await stored();
check('delete takes the card away', !cards.some((c) => c.includes('Three by two')), JSON.stringify(cards));

// 14. Left-drag pans the wall; the grid belongs to it, so the lines move.
// Evidence on the dev server is the camera itself (the hook carries it);
// on a build there is no hook, so a strip of the wall is compared before
// and after the drag. The drag starts on an empty cell: a left drag on a
// card moves the card.
const strip = async () => {
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 20, y: 560, width: 300, height: 40, scale: 1 } });
  return Buffer.from(data, 'base64').toString('base64');
};
const before = await strip();
const cam0 = await evaluate(`window.__todaywall ? { x: window.__todaywall.cam.x, y: window.__todaywall.cam.y } : null`);
// Columns run -4..4 at 1400 px wide; -3 is safely on screen.
const a = await centre(-3, 1);
const b = { x: a.x - 160, y: a.y + 80 };
await drag(a, b);
await frames(10);
const after = await strip();
const cam1 = await evaluate(`window.__todaywall ? { x: window.__todaywall.cam.x, y: window.__todaywall.cam.y } : null`);
t = await target();
const movedCam = cam0 && cam1 && (cam0.x !== cam1.x || cam0.y !== cam1.y);
check('a left drag pans the wall and selects nothing',
  t === 'nothing selected' && (movedCam || before !== after),
  `${t} · cam ${JSON.stringify(cam0)} -> ${JSON.stringify(cam1)} · strip ${before === after ? 'unchanged' : 'changed'}`);

// 15. A right click opens the same menu: on a card it offers view/delete.
{
  // A note card to aim at (the checks above deleted theirs).
  const pR = await centre(-2, -2);
  await mouse('mousePressed', pR.x, pR.y, 'right'); await mouse('mouseReleased', pR.x, pR.y, 'right');
  await wait(250);
  const onEmpty = await evaluate(`(() => {
    const m = document.querySelector('.cell-menu');
    return m ? { open: true, add: !!m.querySelector('.cell-menu__head'), view: !!m.querySelector('[data-act="view"]'), del: !!m.querySelector('[data-act="delete"]') } : { open: false };
  })()`);
  check('a right click on an empty cell offers add (no view/delete)',
    onEmpty.open === true && onEmpty.add === true && !onEmpty.view && !onEmpty.del,
    JSON.stringify(onEmpty));
  await evaluate(`(() => { document.querySelector('.cell-menu__head')?.click(); return true; })()`);
  await evaluate(`(() => { document.querySelector('.cell-menu__kind[data-kind="note"]')?.click(); return true; })()`);
  await frames(8);
  await mouse('mousePressed', pR.x, pR.y, 'right'); await mouse('mouseReleased', pR.x, pR.y, 'right');
  await wait(250);
  const menuOn = await evaluate(`(() => {
    const m = document.querySelector('.cell-menu');
    return m ? {
      view: !!m.querySelector('[data-act="view"]'),
      del: !!m.querySelector('[data-act="delete"]'),
    } : null;
  })()`);
  check('a right click opens the menu with view and delete on the card',
    onEmpty.add === true && !!menuOn && menuOn.view && menuOn.del, JSON.stringify({ onEmpty, menuOn }));
}

// 16. The view tab renders the card fullscreen: a card is made, its menu
// opens, and the view URL is captured and then opened in this tab.
const p15 = await centre(-3, -2);
await mouse('mousePressed', p15.x, p15.y); await mouse('mouseReleased', p15.x, p15.y);
await wait(250);
await evaluate(`(() => {
  document.querySelector('.cell-menu__head')?.click();
  return true;
})()`);
await evaluate(`(() => {
  document.querySelector('.cell-menu__kind[data-kind="note"]')?.click();
  return true;
})()`);
await frames(8);
const p15b = await centre(-3, -2);
await mouse('mousePressed', p15b.x, p15b.y); await mouse('mouseReleased', p15b.x, p15b.y);
await wait(250);
const opened15 = await evaluate(`(() => {
  let url = '';
  const orig = window.open;
  window.open = (u) => { url = String(u); return null; };
  const p = document.querySelector('.cell-menu [data-act="view"]');
  if (p) p.click();
  window.open = orig;
  return url;
})()`);
if (opened15) {
  // Clean up: the note card the check made goes away again.
  await evaluate(`(() => {
    const cards = JSON.parse(localStorage.getItem('todaywall.layout.private') ?? '[]')
      .filter((c) => !(c.cx === -3 && c.cy === -2 && c.kind === 'note' && !c.html));
    localStorage.setItem('todaywall.layout.private', JSON.stringify(cards));
    return true;
  })()`);
  await send('Page.navigate', { url: new URL(opened15, PAGE).href });
  await ready();
  await wait(600);
  const v = await evaluate(`(() => {
    const card = document.querySelector('#stage .card');
    const r = card?.getBoundingClientRect();
    return r ? {
      w: r.width, h: r.height, vw: window.innerWidth, vh: window.innerHeight,
      view: document.body.classList.contains('is-view'),
      pin: document.querySelector('.view-pin')?.textContent ?? '',
      canvas: !!document.getElementById('wall'),
    } : null;
  })()`);
  const fills = v && (v.w >= v.vw * 0.7 || v.h >= v.vh * 0.7);
  check('the view tab shows one card, nearly fullscreen', !!v && fills && v.view && !v.canvas,
    JSON.stringify(v));
} else {
  check('the view tab shows one card, nearly fullscreen', false, 'no view URL opened');
}

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(0);
