// The selection, used through the page only. The middle button selects:
// a press takes a card whole, or one empty cell, and a drag grows that
// to the pointer, with no size limit. A left click selects nothing. A
// size typed in the edit window keeps the top-left cell of the cells the
// menu was opened on, and HTML added there becomes one card of that size.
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
  for (let i = 0; i < 80; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
};
await ready();
// A wall without the demo cards, so every cell the test uses is free but
// two notes: `keep`, which stays where it is, and `wide`, three cells
// long, the card a middle click selects whole.
await evaluate(`(() => {
  const b = document.querySelector('#welcome .welcome__start'); if (b) b.click();
  localStorage.setItem('todaywall.layout.private', JSON.stringify([
    { id: 'keep', kind: 'note', label: 'kept', cx: 0, cy: 2, wCells: 1, hCells: 1, data: { title: 'kept', body: 'still here' } },
    { id: 'wide', kind: 'note', label: 'wide', cx: -4, cy: 0, wCells: 3, hCells: 1, data: { title: 'wide', body: 'three cells' } },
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

// What the status pill says about the selection, which is what the
// checks compare: the cells selected, or that none is. The pill says
// "no selection" while it ticks, and "nothing selected" right after a
// change; both mean none.
const target = async () => {
  const t = await evaluate(`document.getElementById('hud').textContent.split(' · ').pop()`);
  return t === 'no selection' ? 'nothing selected' : t;
};
const stored = () => evaluate(`JSON.parse(localStorage.getItem('todaywall.layout.private') ?? '[]').map((c) => [c.cx, c.cy, c.wCells, c.hCells, c.html ?? c.kind].join(' '))`);
// The edit window, opened by the menu's edit on a cell: the cells it says
// it works on, and what it does with code written in it.
const editWindowOn = async (a) => {
  await rightClick(a);
  await evaluate(`(() => { document.querySelector('.cell-menu [data-act="edit"]').click(); return true; })()`);
  await wait(150);
  return evaluate(`document.getElementById('edit-where').textContent`);
};
// Type a size in the window's row for it, the way a key would.
const typeSize = (cols, rows) => evaluate(`(() => {
  for (const [id, v] of [['edit-cols', ${JSON.stringify(cols)}], ['edit-rows', ${JSON.stringify(rows)}]]) {
    const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return document.getElementById('edit-where').textContent;
})()`);
const addHtml = async (html) => {
  await evaluate(`(() => { const i = document.getElementById('edit-html'); i.value = ${JSON.stringify(html)}; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await evaluate(`document.getElementById('edit-put').click(); true`);
  await frames(12);
};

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
    buttons: type === 'mouseReleased' ? 0 : button === 'middle' ? 4 : button === 'right' ? 2 : 1,
    clickCount: 1,
  });
// A click in place: the middle button selects, the right one opens the
// menu, and the left one does neither.
const middleClick = async (a) => {
  await mouse('mousePressed', a.x, a.y, 'middle'); await mouse('mouseReleased', a.x, a.y, 'middle');
  await wait(250);
};
const leftClick = async (a) => {
  await mouse('mousePressed', a.x, a.y); await mouse('mouseReleased', a.x, a.y);
  await wait(250);
};
const rightClick = async (a) => {
  await mouse('mousePressed', a.x, a.y, 'right'); await mouse('mouseReleased', a.x, a.y, 'right');
  await wait(250);
};
const escape = async () => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait(200);
};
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

// 3b. A press of the middle button selects where it lands: the whole
// card, from whichever of its cells, or the one cell if it is empty.
await middleClick(await centre(-3, 0));
t = await target();
check('a middle click on a card selects the whole card', t === '3 × 1 at (-4, 0)', t);
p = await centre(-4, 3);
await middleClick(p);
t = await target();
check('a middle click on an empty cell selects that cell', t === '1 × 1 at (-4, 3)', t);

// 3c. A drag that starts on a card keeps the card whole and reaches from
// it to the pointer.
await dragMiddle(await centre(-3, 0), await centre(-1, 0));
t = await target();
check('a middle drag from a card selects the card and the cells to the pointer',
  t === '4 × 1 at (-4, 0)', t);

// 3d. The selection has no size limit: a drag seven cells tall keeps all
// seven.
await dragMiddle(await centre(-4, -3), await centre(-4, 3));
t = await target();
check('a middle drag is not cut to five cells tall', t === '1 × 7 at (-4, -3)', t);
await escape();

// 4. A left click selects nothing — not the cell it lands on — and
// opens no menu; it also clears what the middle button selected. A
// right click selects the cell and opens the menu on it.
await leftClick(p);
t = await target();
const menu4 = await evaluate(`!!document.querySelector('.cell-menu')`);
check('a left click selects nothing and opens no menu',
  t === 'nothing selected' && !menu4, `${t} · menu ${menu4}`);
await middleClick(p);
await leftClick(p);
t = await target();
check('a left click clears a selection made with the middle button', t === 'nothing selected', t);
await rightClick(p);
t = await target();
check('a right click opens the menu on the selected cell',
  t === '1 × 1 at (-4, 3)' && await evaluate(`!!document.querySelector('.cell-menu')`), t);

// 5. The menu's edit opens the edit window, and a template picked there
// then saved makes a card of the full cell.
await evaluate(`(() => { document.querySelector('.cell-menu [data-act="edit"]').click(); return true; })()`);
const picks = await evaluate(`document.querySelectorAll('#edit-window[open] .edit-shader[data-name="note"]').length`);
check("the menu's edit opens the edit window with the templates", picks >= 1, `${picks} picks`);
await evaluate(`(() => { document.querySelector('#edit-window .edit-shader[data-name="note"]').click(); return true; })()`);
await evaluate(`(() => { document.getElementById('edit-put').click(); return true; })()`);
await frames(6);
let cards = await stored();
check('a template picked in the window makes a card at the cell', cards.some((c) => c.startsWith('-4 3 1 1 <div')), JSON.stringify(cards.map((c) => c.split(' ').slice(0, 4).join(' '))));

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
// A right click inside the selection keeps it and opens the menu on it.
const insideP = await centre(-3, -1);
await rightClick(insideP);
await evaluate(`(() => { document.querySelector('.cell-menu [data-act="edit"]').click(); return true; })()`);
await evaluate(`(() => { document.querySelector('#edit-window .edit-shader[data-name="note"]').click(); return true; })()`);
await evaluate(`(() => { document.getElementById('edit-put').click(); return true; })()`);
await frames(6);
cards = await stored();
check('a 3 × 2 selection gets a 3 × 2 card', cards.some((c) => c.startsWith('-4 -2 3 2 <div')), JSON.stringify(cards.map((c) => c.split(' ').slice(0, 4).join(' '))));

// 8. A size typed in the edit window makes the new card that size, and
// is not cut to 10 × 5. It is typed for a card to come, from the
// top-left cell of the cells the menu was opened on: the note from
// check 5 stands there, so it is deleted through the menu first.
p = await centre(-4, 3);
await rightClick(p);
await evaluate(`document.querySelector('.cell-menu [data-act="delete"]').click(); true`);
await wait(250);
t = await target();
check('delete removes the card, and the selection with it', t === 'nothing selected' && !(await stored()).includes('-4 3 1 1 note'), `${t} · ${JSON.stringify(await stored())}`);
await editWindowOn(p);
t = await typeSize('12', '9');
check('a typed size larger than 10 × 5 is kept', t === 'the new card fills 12 × 9 cells at (-4, 3)', t);

// 8b. HTML added with it becomes one card of that size, drawn on the
// wall.
await addHtml('<h3>Twelve by nine</h3><p>injected</p>');
cards = await stored();
check('HTML added with a typed size of 12 × 9 becomes a 12 × 9 card',
  cards.includes('-4 3 12 9 <h3>Twelve by nine</h3><p>injected</p>'), JSON.stringify(cards));
p = await centre(-4, 3);
const hit8 = await evaluate(`(() => { const el = document.elementFromPoint(${p.x}, ${p.y}); return el ? (el.closest('.card')?.textContent ?? el.id ?? el.tagName) : 'nothing'; })()`);
check('the 12 × 9 card is drawn where it was put', /Twelve by nine/.test(hit8), hit8);

// 9. HTML becomes one card of the cells the window was opened on: a
// 3 × 2 selection at rows -3..-2. The menu is opened on a cell of it
// that is empty, so the window adds a card rather than editing the note
// from check 7, which lies on its lower row; placeHtml merges every card
// that covers any cell of the selection into one.
await dragMiddle(await centre(-4, -3), await centre(-2, -2));
t = await editWindowOn(await centre(-3, -3));
check('a right click inside a selection opens the window on the whole selection', t === 'the new card fills 3 × 2 cells at (-4, -3)', t);
await addHtml('<h3>Three by two</h3><p>injected</p>');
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
await rightClick(p);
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
await rightClick(p);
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
    return m ? { open: true, edit: !!m.querySelector('[data-act="edit"]'), view: !!m.querySelector('[data-act="view"]'), del: !!m.querySelector('[data-act="delete"]') } : { open: false };
  })()`);
  check('a right click on an empty cell offers edit (no view/delete)',
    onEmpty.open === true && onEmpty.edit === true && !onEmpty.view && !onEmpty.del,
    JSON.stringify(onEmpty));
  await evaluate(`(() => { document.querySelector('.cell-menu [data-act="edit"]')?.click(); return true; })()`);
  await evaluate(`(() => { document.querySelector('#edit-window .edit-shader[data-name="note"]')?.click(); return true; })()`);
  await evaluate(`(() => { document.getElementById('edit-put')?.click(); return true; })()`);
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
    onEmpty.edit === true && !!menuOn && menuOn.view && menuOn.del, JSON.stringify({ onEmpty, menuOn }));
}

// 16. The view tab renders the card fullscreen: a card is made, its menu
// opens, and the view URL is captured and then opened in this tab.
const p15 = await centre(-3, -2);
await rightClick(p15);
await evaluate(`(() => {
  document.querySelector('.cell-menu [data-act="edit"]')?.click();
  return true;
})()`);
await evaluate(`(() => {
  document.querySelector('#edit-window .edit-shader[data-name="note"]')?.click();
  document.getElementById('edit-put')?.click();
  return true;
})()`);
await frames(8);
const p15b = await centre(-3, -2);
await rightClick(p15b);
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
  // Clean up: the note card the check made goes away again. It shows the
  // template's code, so it is matched by its place, not by its kind.
  await evaluate(`(() => {
    const cards = JSON.parse(localStorage.getItem('todaywall.layout.private') ?? '[]')
      .filter((c) => !(c.cx === -3 && c.cy === -2 && c.wCells === 1 && c.hCells === 1 && c.html));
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

// 17. A card has no size limit either, and one far wider than ten cells
// is still drawn once the wall is panned so that the cell it is found
// by, that of its top-left corner, is far off the screen. The wall is
// panned with real drags until the card's right end comes in from beyond
// the right edge of the window: its left end is then more than twenty
// cells past the left edge, since the card is thirty cells wide.
await evaluate(`(() => {
  localStorage.setItem('todaywall.layout.private', JSON.stringify([
    { id: 'long', kind: 'note', label: 'note', cx: 0, cy: 0, wCells: 30, hCells: 3,
      data: { title: 'Thirty cells wide', body: 'its left end leaves the screen' } },
  ]));
  return true;
})()`);
await send('Page.navigate', { url: PAGE });
await ready();
await wait(800);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
await frames(10);

// What is under a point: a card (only a drawn one takes a hit), or what else.
const under = (x, y) => evaluate(`(() => {
  const el = document.elementFromPoint(${x}, ${y});
  return el?.closest?.('.card') ? 'card' : (el?.id ?? el?.tagName ?? 'nothing');
})()`);
check('a card thirty cells wide is drawn', await under(900, 600) === 'card' && await under(1300, 600) === 'card');
// One slow drag to the left on an empty row, looking further right. It
// ends with 1 px moves, so the camera does not glide on after it.
const pan = async () => {
  const a = { x: 1000, y: 250 }, b = { x: 150, y: 250 };
  await mouse('mousePressed', a.x, a.y);
  for (let i = 1; i <= 24; i++) {
    await mouse('mouseMoved', a.x + (b.x - a.x) * (i / 24) * 0.995, a.y);
    await wait(12);
  }
  await mouse('mouseMoved', b.x - 1, b.y); await wait(12);
  await mouse('mouseMoved', b.x, b.y); await wait(12);
  await mouse('mouseReleased', b.x, b.y);
  await wait(500);
  await frames(4);
};
let past = false;
for (let i = 0; i < 12 && !past; i++) {
  await pan();
  past = (await under(1300, 600)) !== 'card';
}
// Where the card's right end is now, to its nearest ten pixels.
let edge = -1;
for (let x = 1390; x >= 0 && edge < 0; x -= 10) {
  if ((await under(x, 600)) === 'card') edge = x;
}
const inside = edge >= 0 && (await under(edge - 60, 600)) === 'card';
const outside = edge >= 0 && (await under(Math.min(1399, edge + 60), 600)) !== 'card';
const farLeft = (await under(5, 600)) === 'card';
check('and it is still drawn with its left end far off the screen',
  past && inside && outside && farLeft, JSON.stringify({ past, edge, inside, outside, farLeft }));

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(0);
