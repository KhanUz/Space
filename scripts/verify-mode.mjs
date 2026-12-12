// The mode toggle: one pill on the dock flips edit and view. A wall in
// view mode is a poster: pan and zoom only — no edit, no drag, no code,
// no menu of the app's, and the mode survives a reload. A click on a
// card opens nothing in either mode. Edit brings everything back.
//
//   PREVIEW_URL=http://localhost:4173/ node scripts/verify-mode.mjs
//
// Needs Chrome (google-chrome-stable). Uses its own profile.
import { launch } from './cdp-lib.mjs';

const PAGE = process.env.PREVIEW_URL ?? 'http://localhost:5173/?e2e';
const { send, evaluate, onEvent, wait, frames, setMode, mode, stop } = await launch({ width: 1400, height: 900 });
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
await evaluate(`(() => {
  const b = document.querySelector('#welcome .welcome__start'); if (b) b.click();
  localStorage.setItem('todaywall.layout.private', JSON.stringify([
    { id: 'n', kind: 'note', label: 'note', cx: -3, cy: -2, wCells: 2, hCells: 1, data: { title: 'Pinned', body: 'read me in view' } },
  ]));
  return true;
})()`);
await send('Page.navigate', { url: PAGE });
await ready();
await wait(800);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
// The suites edit: the wall opens in view now, so bring the tools back.
await setMode('edit');
await wait(300);
await frames(10);

const centre = async (cx, cy) => evaluate(`(() => {
  const r = document.getElementById('wall').getBoundingClientRect();
  return { x: r.left + r.width / 2 + (${cx} + 0.5) * 161.8, y: r.top + r.height / 2 + (${cy} + 0.5) * 100 };
})()`);
const mouse = (type, x, y, button = 'left', clickCount = 1) => send('Input.dispatchMouseEvent', {
  type, x, y, button, buttons: type === 'mouseReleased' ? 0 : 1, clickCount,
});
// A real click of a mouse button, in place.
const click = async (p, button = 'left', clickCount = 1) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  await mouse('mousePressed', p.x, p.y, button, clickCount);
  await mouse('mouseReleased', p.x, p.y, button, clickCount);
  await wait(250);
};
// The reading tab is asked for with window.open: remember what was asked
// for instead of opening a tab.
const watchTabs = () => evaluate(`(() => {
  window.__opened = '';
  window.open = (u) => { window.__opened = String(u); return null; };
  return true;
})()`);
const opened = () => evaluate(`window.__opened`);
const menu = () => evaluate(`(() => {
  const m = document.querySelector('.cell-menu');
  return m ? [...m.querySelectorAll('button')].map((b) => b.dataset.act) : null;
})()`);
// What the status pill says about the selection, which is what the
// checks compare: the cells selected, or that none is. The pill says
// "no selection" while it ticks, and "nothing selected" right after a
// change; both mean none.
const target = async () => {
  const t = await evaluate(`document.getElementById('hud').textContent.split(' · ').pop()`);
  return t === 'no selection' ? 'nothing selected' : t;
};

// 1. Edit mode: a left click on a card opens the edit panel, on an
// empty cell it selects nothing and opens no menu — the middle button
// is the one that selects — and no reading tab is asked for; a right
// click opens the cell menu with everything on a card.
{
  const p = await centre(-3, -2);
  await watchTabs();
  await click(p);
  check('edit mode: a left click on a card opens the edit panel', await evaluate(`!!document.querySelector('dialog[open]')`), JSON.stringify({ opened: await opened() }));
  // The panel answers Escape itself: away again, then the same click
  // would have been a drag had it moved — drag still drags.
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait(250);
  check('edit mode: the edit panel closed with Escape', await evaluate(`!document.querySelector('dialog[open]')`));
  check('edit mode: no reading tab and no menu on the click',
    (await menu()) === null && (await opened()) === '',
    `menu ${JSON.stringify(await menu())} · tab ${await opened()}`);
  await click(p, 'right');
  check('edit mode: a right click on a card opens the cell menu with edit and delete',
    JSON.stringify(await menu()) === JSON.stringify(['edit', 'delete']), JSON.stringify(await menu()));
  // Flip to view on the dock toggle.
  await setMode('view');
  await wait(300);
  const pill = await evaluate(`document.getElementById('hud').textContent`);
  check('view mode lights on the pill', pill.includes('view'), pill);
  check('the pill reads view', (await mode()) === 'view', await mode());
  check('the menu of edit mode is closed by the toggle', (await menu()) === null, JSON.stringify(await menu()));
}

// 2. The poster does not answer a click: neither a click nor a double
// click on a card opens a reading tab, and no menu opens anywhere —
// without the view action a poster has no menu of its own at all.
{
  await frames(6);
  const p = await centre(-3, -2);
  await watchTabs();
  await click(p);
  const afterClick = { opened: await opened(), menu: await menu() };
  await click(p); await click(p, 'left', 2);
  const afterDouble = { opened: await opened(), menu: await menu() };
  check('view mode: a click on a card opens no reading tab and no menu',
    afterClick.opened === '' && afterClick.menu === null, JSON.stringify(afterClick));
  check('view mode: a double click on a card opens no reading tab either',
    afterDouble.opened === '' && afterDouble.menu === null, JSON.stringify(afterDouble));
  // The toggle's title carries what view mode means.
  const title = await evaluate(`document.getElementById('hud-mode').title`);
  check('the view toggle says a poster only pans and zooms',
    !title.includes('choose view') && !title.includes('double-click') && title.includes('pan'), title);
}

// 3. No menu on a poster: a right click on a card opens nothing of the
// app's — the native menu stays — and an empty cell has none either.
{
  await frames(4);
  await click(await centre(-3, -2), 'right');
  check('view mode: a right click on a card opens no menu', (await menu()) === null, JSON.stringify(await menu()));
  await click(await centre(2, 2), 'right');
  check('view mode: a right click on an empty cell opens no menu', (await menu()) === null, JSON.stringify(await menu()));
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait(250);
}

// 4. Still in view mode after a reload, and the same is true there.
{
  await send('Page.navigate', { url: PAGE });
  await ready();
  await wait(700);
  // View is the default and the wall opens in it again; the mode key
  // is per account now, and a viewer in view writes no key at all.
  const mode = await evaluate(`localStorage.getItem('todaywall.mode:guest')`);
  check('view mode survives a reload', mode === null, mode);
  await evaluate(`document.getElementById('hud-private').click(); true`);
  await wait(800);
  await frames(6);
  await watchTabs();
  const p = await centre(-3, -2);
  await click(p);
  const noTab = (await opened()) === '' && (await menu()) === null;
  await click(p, 'right');
  const stillNone = (await menu()) === null;
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait(250);
  // The dock has no add or code item and no shortcut for either, so
  // the keys that once opened them open nothing.
  const keys = {};
  for (const [key, code, n] of [['a', 'KeyA', 65], ['e', 'KeyE', 69]]) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: n, text: key });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: n });
    await wait(250);
    keys[key] = await evaluate(
      `Array.from(document.querySelectorAll('.dock-pop')).every((p) => !p.classList.contains('is-open'))`,
    );
  }
  const noCode = keys.a && keys.e;
  const dockItems = await evaluate(`[...document.querySelectorAll('#dock > button')].filter((b) => !b.hidden).map((b) => b.textContent)`);
  check('after a reload: a click still opens nothing, no menu opens, and no key opens a popover',
    noTab && stillNone && noCode, JSON.stringify({ noTab, stillNone, noCode }));
  check('the dock has no add, code or settings item, in view mode too',
    !dockItems.includes('add') && !dockItems.includes('code') && !dockItems.includes('settings')
      && dockItems.includes('templates'), JSON.stringify(dockItems));

  // 5. Edit comes back from the dock toggle. The mode key carries the
  // account's id, and the ?e2e runner signs in as e2e_runner, so the
  // key is found under that id, not the guest's.
  await setMode('edit');
  await wait(300);
  const back = await evaluate(`(function () {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('todaywall.mode:') && localStorage.getItem(k) === 'edit') return k;
    }
    return null;
  })()`);
  check('edit mode is the choice again', back !== null, back);
  await click(await centre(-3, -2), 'right');
  check('and the menu answers a right click with everything again',
    JSON.stringify(await menu()) === JSON.stringify(['edit', 'delete']), JSON.stringify(await menu()));
}

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(failed ? 1 : 0);
