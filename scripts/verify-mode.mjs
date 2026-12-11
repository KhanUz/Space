// The mode switch: settings on the dock offers edit and view. A wall in
// view mode is a poster: pan and zoom, and a menu with view alone over a
// card — no edit, no drag, no code — and the mode survives a reload. A
// click on a card opens nothing in either mode: the menu's view is the
// way to read a card fullscreen. Edit brings everything back.
//
//   PREVIEW_URL=http://localhost:4173/ node scripts/verify-mode.mjs
//
// Needs Chrome (google-chrome-stable). Uses its own profile.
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

// 1. Edit mode: a left click selects nothing and opens no menu — the
// middle button is the one that selects — and asks for no reading tab;
// a right click opens the cell menu with everything on a card.
{
  const p = await centre(-3, -2);
  await watchTabs();
  await click(p);
  check('edit mode: a left click selects nothing, opens no menu and no reading tab',
    (await target()) === 'nothing selected' && (await menu()) === null && (await opened()) === '',
    `${await target()} · tab ${await opened()}`);
  await click(p, 'right');
  check('edit mode: a right click on a card opens the cell menu with edit, view and delete',
    JSON.stringify(await menu()) === JSON.stringify(['edit', 'view', 'delete']), JSON.stringify(await menu()));
  // Switch to view mode in settings.
  await evaluate(`document.getElementById('dock-settings').click(); true`);
  await wait(200);
  await evaluate(`document.getElementById('settings-mode-view').click(); true`);
  await wait(300);
  const pill = await evaluate(`document.getElementById('hud').textContent`);
  check('view mode lights on the pill', pill.includes('view'), pill);
  check('the menu of edit mode is closed by the switch', (await menu()) === null, JSON.stringify(await menu()));
}

// 2. The poster does not answer a click: neither a click nor a double
// click on a card opens the reading tab, and no menu opens.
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
  // The popover is in the page body, not in the dock: it is the one
  // holding the mode switch.
  const note = await evaluate(`(() => {
    const pop = document.getElementById('settings-mode-view').closest('.dock-pop');
    return pop.querySelector('.account__note').textContent;
  })()`);
  check('settings says that a card is read from the menu in view mode',
    note.includes('right-click a card and choose view') && !note.includes('double-click'), note.slice(0, 160));
}

// 3. The menu is the way to read a card: a right click on a card in view
// mode opens it with view alone, and view asks for the reading tab. A
// right click on an empty cell opens nothing.
{
  const p = await centre(-3, -2);
  await click(p, 'right');
  check('view mode: a right click on a card opens the menu with view alone',
    JSON.stringify(await menu()) === JSON.stringify(['view']), JSON.stringify(await menu()));
  check('view mode: the menu selects nothing', (await target()) === 'nothing selected', await target());
  await evaluate(`document.querySelector('.cell-menu [data-act="view"]').click(); true`);
  await wait(250);
  const url = await opened();
  check("view mode: view in the menu asks for the reading tab, and the menu closes",
    url.includes('view=') && (await menu()) === null, url.slice(0, 80));
  // An empty cell: no menu of the app's.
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
  const mode = await evaluate(`localStorage.getItem('todaywall.mode')`);
  check('view mode survives a reload', mode === 'view', mode);
  await evaluate(`document.getElementById('hud-private').click(); true`);
  await wait(800);
  await frames(6);
  await watchTabs();
  const p = await centre(-3, -2);
  await click(p);
  const noTab = (await opened()) === '' && (await menu()) === null;
  await click(p, 'right');
  const viewOnly = JSON.stringify(await menu()) === JSON.stringify(['view']);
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
  check('after a reload: a click still opens nothing, the menu offers view alone, and no key opens a popover',
    noTab && viewOnly && noCode, JSON.stringify({ noTab, viewOnly, noCode }));
  check('the dock has no add or code item, in view mode too',
    !dockItems.includes('add') && !dockItems.includes('code') && dockItems.includes('settings'), JSON.stringify(dockItems));

  // 5. Edit comes back from settings.
  await evaluate(`document.getElementById('dock-settings').click(); true`);
  await wait(200);
  await evaluate(`document.getElementById('settings-mode-edit').click(); true`);
  await wait(300);
  const back = await evaluate(`localStorage.getItem('todaywall.mode')`);
  check('edit mode is the choice again', back === 'edit', back);
  await click(await centre(-3, -2), 'right');
  check('and the menu answers a right click with everything again',
    JSON.stringify(await menu()) === JSON.stringify(['edit', 'view', 'delete']), JSON.stringify(await menu()));
}

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(failed ? 1 : 0);
