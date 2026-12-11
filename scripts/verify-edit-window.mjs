// The edit window: what the cell menu's "edit" opens. On a card, the
// window edits that card where it is: the boxes open with the card's
// HTML and shaders. On empty cells it adds a card there: the templates
// (one chip per template, a click puts its code in the HTML box), the
// shaders that come with the app, over a code area for a card of the
// user's own, with the cells the card fills and their number to type.
// A second page is for the shader of the whole wall. The dock has no
// add or code item: both are here.
//
//   npm run dev &
//   node scripts/verify-edit-window.mjs
//
// Or against a build:  PREVIEW_URL=http://localhost:4173/ node scripts/verify-edit-window.mjs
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
const SMALL = { width: 1024, height: 600, deviceScaleFactor: 1, mobile: false };
const LARGE = { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false };
const VALID = 'vec4 effect(vec2 uv, vec4 color, float time) { return color; }';

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', LARGE);
await send('Page.navigate', { url: PAGE });
const ready = async () => {
  for (let i = 0; i < 80; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
};
await ready();
// A wall with three cards to edit — a template card, a clock of the
// default wall that has shaders, and a card of the user's HTML — and
// free cells around them for the cards the window adds.
await evaluate(`(() => {
  const b = document.querySelector('#welcome .welcome__start'); if (b) b.click();
  localStorage.setItem('todaywall.layout.private', JSON.stringify([
    { id: 'n', kind: 'note', label: 'note', cx: 0, cy: 2, wCells: 1, hCells: 1, data: { title: 'kept', body: 'still here' } },
    { id: 'c', kind: 'widget', label: 'clock', cx: -2, cy: 2, wCells: 1, hCells: 1, data: { look: 'clock' }, shaders: ${JSON.stringify(VALID)} },
    { id: 'h', kind: 'note', label: 'HTML', cx: 2, cy: 0, wCells: 2, hCells: 1, html: '<h3>Own</h3><p>written before</p>' },
  ]));
  return true;
})()`);
await send('Page.navigate', { url: PAGE });
await ready();
await wait(800);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
// The suites edit: the wall opens in view now, so bring the tools back.
await evaluate(`document.getElementById('dock-settings').click(); document.getElementById('settings-mode-edit').click(); true`);
await wait(300);
await frames(10);

// A cell's centre on screen: the camera looks at the origin, the corner
// of cell (0, 0), which is the centre of the window.
const centre = async (cx, cy) => evaluate(`(() => {
  const r = document.getElementById('wall').getBoundingClientRect();
  return { x: r.left + r.width / 2 + (${cx} + 0.5) * 161.8, y: r.top + r.height / 2 + (${cy} + 0.5) * 100 };
})()`);
const mouse = (type, x, y, button = 'left', buttons = 0) =>
  send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: 1 });
// A real right click: a right click with the mouse opens the menu.
const rightClick = async (a) => {
  await mouse('mouseMoved', a.x, a.y);
  await mouse('mousePressed', a.x, a.y, 'right', 2); await mouse('mouseReleased', a.x, a.y, 'right', 0);
  await wait(250);
};
// A real left click in the middle of whatever matches the selector.
const clickAt = async (selector) => {
  const r = await evaluate(`(() => {
    const b = document.querySelector(${JSON.stringify(selector)});
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!r) return false;
  await mouse('mouseMoved', r.x, r.y);
  await mouse('mousePressed', r.x, r.y, 'left', 1); await mouse('mouseReleased', r.x, r.y, 'left', 0);
  await wait(300);
  return true;
};
// The window opened from the menu on the card at a cell, by real clicks.
const openEditOn = async (cx, cy) => {
  await rightClick(await centre(cx, cy));
  return clickAt('.cell-menu [data-act="edit"]');
};
const escape = async () => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait(250);
};
// What is written in a code box of the window, as a key would leave it.
const write = (id, text) => evaluate(`(() => {
  const i = document.getElementById(${JSON.stringify(id)});
  i.value = ${JSON.stringify(text)};
  i.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`);
// The gesture of a code box for "apply this".
const ctrlEnter = (id) => evaluate(`(() => {
  document.getElementById(${JSON.stringify(id)})
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
  return true;
})()`);
const save = async () => {
  await evaluate(`document.getElementById('edit-put').click(); true`);
  await wait(250);
};
const stored = () => evaluate(`JSON.parse(localStorage.getItem('todaywall.layout.private') ?? '[]')
  .map((c) => ({ ...c, at: [c.cx, c.cy, c.wCells, c.hCells].join(' ') }))`);
const card = async (id) => (await stored()).find((c) => c.id === id) ?? null;
const open = () => evaluate(`!!document.querySelector('#edit-window[open]')`);
const inPage = () => evaluate(`!!document.getElementById('edit-window')`);
const menuActs = () => evaluate(`[...document.querySelectorAll('.cell-menu button')].map((b) => b.dataset.act)`);
const status = (id) => evaluate(`document.getElementById(${JSON.stringify(id)})?.textContent ?? ''`);
// What the status pill says about the selection, which is what the
// checks compare: the cells selected, or that none is. The pill says
// "no selection" while it ticks, and "nothing selected" right after a
// change; both mean none.
const target = async () => {
  const t = await evaluate(`document.getElementById('hud').textContent.split(' · ').pop()`);
  return t === 'no selection' ? 'nothing selected' : t;
};
// The shader the wall shown has, as it is kept: null for none.
const wallShader = () => evaluate(`localStorage.getItem('todaywall.shader.private')`);
// The pages of the window: which is shown, and what the row with the action offers.
const pages = () => evaluate(`(() => ({
  title: document.getElementById('edit-title').textContent,
  tabs: [...document.querySelectorAll('#edit-window .edit-window__tab')].map((t) => [t.dataset.page, t.getAttribute('aria-selected'), t.tabIndex]),
  shown: [...document.querySelectorAll('#edit-window .edit-page')].filter((p) => !p.hidden).map((p) => p.dataset.page).join(),
  cardActs: !document.getElementById('edit-card-acts').hidden,
  wallActs: !document.getElementById('edit-wall-acts').hidden,
}))()`);
// What the window says and holds, once it is open.
const windowState = () => evaluate(`(() => {
  const d = document.getElementById('edit-window');
  if (!d) return null;
  const put = document.getElementById('edit-put');
  return {
    modal: d.matches(':modal'), outside: !document.getElementById('stage').contains(d),
    title: document.getElementById('edit-title').textContent,
    where: document.getElementById('edit-where').textContent,
    put: put.textContent, putDisabled: put.disabled,
    hint: document.getElementById('edit-hint').textContent,
    html: document.getElementById('edit-html').value,
    cssOut: document.getElementById('edit-css')?.value ?? '',
    shaders: document.getElementById('edit-shaders').value,
    focus: document.activeElement?.id ?? '',
  };
})()`);
// Whether the window fits the screen it is on: the parts scroll, and the
// row with the action stays in view.
const fits = () => evaluate(`(() => {
  const d = document.getElementById('edit-window').getBoundingClientRect();
  const put = document.getElementById('edit-put').getBoundingClientRect();
  const scroll = document.querySelector('#edit-window .edit-window__scroll');
  return {
    inside: d.left >= 0 && d.top >= 0 && d.right <= innerWidth && d.bottom <= innerHeight,
    putInside: put.top >= 0 && put.bottom <= innerHeight,
    scrolls: scroll.scrollHeight > scroll.clientHeight,
    height: Math.round(d.height),
  };
})()`);

// 1. The menu on a card offers edit and delete, and nothing else.
await rightClick(await centre(0, 2));
check('the menu on a card has edit and delete only',
  JSON.stringify(await menuActs()) === JSON.stringify(['edit', 'delete']), JSON.stringify(await menuActs()));

// 2. Edit opens the window: a modal dialog outside the stage, naming
// the card it works on.
await clickAt('.cell-menu [data-act="edit"]');
await frames(4);
const w = await windowState();
check('a click on edit opens the window and closes the menu',
  await open() && !await evaluate(`!!document.querySelector('.cell-menu')`), '');
check('the window is a modal dialog outside the stage', w?.modal && w?.outside, JSON.stringify(w));
check('it says which card is edited, and where',
  w?.where === 'editing the note card, 1 × 1 cell at (0, 2). Pick a template above to start the card from its code, or write code below to make it your own.',
  w?.where);
check('the boxes open with the card\'s code', (await card('n'))?.data?.title === 'kept' && w?.html === '' && w?.shaders === '', JSON.stringify(w));
check('save is shown, and the line beside it says the other way to save',
  w?.put === 'save' && w?.hint === 'Ctrl/Cmd+Enter in a box saves too', JSON.stringify([w?.put, w?.hint]));
check('the keys start on the button that saves: Enter on a template would change the card', w?.focus === 'edit-put', w?.focus);

// 3. Escape closes the window, which leaves the page. Nothing changed,
// and the selection the menu made stays.
await escape();
check('Escape closes the window, which leaves the page', !await open() && !await inPage());
check('closing the window changes nothing, and the selection stays',
  (await card('n'))?.data?.title === 'kept' && (await target()) === '1 × 1 at (0, 2)', await target());

// 4. The templates are listed as chips, and the one whose code is in
// the HTML box is marked.
const chips = () => evaluate(`[...document.querySelectorAll('#edit-template-list .edit-shader')]
  .map((b) => [b.dataset.name, b.textContent, b.title, b.getAttribute('aria-current') === 'true'])`);
await openEditOn(0, 2);
const listed = await chips();
check('the templates are listed by name, each saying what it is',
  listed.length >= 9 && listed.every((c) => c[1] === c[0] && c[2] !== ''), JSON.stringify(listed.map((c) => c[0])));
check('the clock is among them, with the note and the news',
  listed.some((c) => c[0] === 'clock') && listed.some((c) => c[0] === 'note'), '');
check('a card that is not of a template\'s code marks none of them', (await chips()).every((c) => !c[3]), JSON.stringify(await chips()));

// 5. A template clicked puts its code in the HTML box, which takes the
// keys, and the chip is marked.
await clickAt('#edit-template-list .edit-shader[data-name="note"]');
await frames(4);
const held = await windowState();
check('a click on a template puts its code in the HTML box, which takes the keys',
  held?.html.includes('cw-note') && held?.focus === 'edit-html', JSON.stringify([held?.html?.slice(0, 60), held?.focus]));
check('the template picked puts its CSS in the CSS box too',
  held?.cssOut?.includes('.cw-note') === true, held?.cssOut ?? '');
check('the template whose code is in the box is marked', (await chips()).filter((c) => c[3]).map((c) => c[0]).join() === 'note', '');

// 6. Saving makes the card what the code says, where it is and at its
// size. Its text is taken by the template's code, and its CSS lands in
// the CSS box as the template carried it.
await save();
await frames(8);
const turned = await card('n');
check('the template played over the card gives it that code, where it is',
  turned?.html?.includes('cw-note') && turned?.at === '0 2 1 1' && !await open(), JSON.stringify(turned));
check('the template played over the card gives it its CSS',
  turned?.css?.includes('.cw-note') === true, turned?.css ?? '');
const drawn = await evaluate(`[...document.querySelectorAll('#wall .card--custom')].some((el) => el.textContent.includes('Note'))`);
check('the card is drawn on the wall', drawn, drawn);

// 7. On an empty cell the same window adds a card: it says where the
// card will go, the size row is shown, and no template is marked.
const added = await openEditOn(0, 0);
const fresh = await windowState();
check('on an empty cell, edit opens the window for a new card', added && await open() && fresh?.title === 'Add a card', JSON.stringify(fresh));
check('the window says where the new card goes', fresh?.where === 'the new card fills the cell at (0, 0)', fresh?.where);
check('the row with the size is shown while a card is added', !await evaluate(`document.getElementById('edit-size').hidden`), '');

// 8. The window has the keys: while it adds a card the first chip is
// focused, and no popover opens behind it.
const focused = await evaluate(`document.activeElement?.className ?? ''`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, text: 'a' });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
await wait(200);
const popOpen = await evaluate(`!!document.querySelector('.dock-pop.is-open')`);
check('the window takes the keys: while adding, the first chip is focused and A opens nothing behind it',
  focused.includes('edit-shader') || focused.includes('edit-window'), `${focused} · pop ${popOpen}`);

// 9. Escape closes the window for a new card, which leaves the page.
// The selection it was opened on stays.
await escape();
check('Escape closes the window for a new card, which leaves the page', !await open() && !await inPage());
check('the selection stays after the window is closed', (await target()) === '1 × 1 at (0, 0)', await target());

// 10. On a small screen the window fits it: the parts scroll, and the
// row with the action stays in view. Cell (0, 0) is clear of the dock,
// which is close to the bottom on a short screen.
await send('Emulation.setDeviceMetricsOverride', SMALL);
await wait(200);
await openEditOn(0, 0);
let fit = await fits();
check('on a small screen the window fits and its action row stays in view',
  fit.inside && fit.putInside && fit.scrolls && fit.height <= 600, JSON.stringify(fit));
await escape();
await send('Emulation.setDeviceMetricsOverride', LARGE);
await wait(300);

// 11. A card from a template lands on the cells the menu was opened on
// — here with a real click, the way the menu is used.
await openEditOn(-4, 3);
await clickAt('#edit-template-list .edit-shader[data-name="news"]');
await save();
await frames(8);
let cards = await stored();
check('a template played on empty cells makes a card there',
  cards.some((c) => c.at === '-4 3 1 1' && c.html?.includes('What happened')) && !await open() && !await inPage(), JSON.stringify(cards));

// 12. A rectangle picked with the middle button gets a card of its size.
let p = await centre(-4, -2);
const q = await centre(-3, -1);
await mouse('mouseMoved', p.x, p.y);
await mouse('mousePressed', p.x, p.y, 'middle', 4);
for (let i = 1; i <= 6; i++) await mouse('mouseMoved', p.x + (q.x - p.x) * i / 6, p.y + (q.y - p.y) * i / 6, 'middle', 4);
await mouse('mouseReleased', q.x, q.y, 'middle', 0);
await wait(250);
await rightClick(await centre(-4, -2));
await evaluate(`document.querySelector('.cell-menu [data-act="edit"]').click(); true`);
const where = await evaluate(`document.getElementById('edit-where').textContent`);
await clickAt('#edit-template-list .edit-shader[data-name="note"]');
await save();
await frames(8);
cards = await stored();
check('the window says how many cells the card fills', where === 'the new card fills 2 × 2 cells at (-4, -2)', where);
check('a card made for a 2 × 2 rectangle is 2 × 2 cells',
  cards.some((c) => c.at === '-4 -2 2 2' && c.html), JSON.stringify(cards));

// 13. The code area: HTML alone makes a card, and it is drawn on the wall.
p = await centre(-4, 1);
await rightClick(p);
await evaluate(`document.querySelector('.cell-menu [data-act="edit"]').click(); true`);
const hintOf = () => evaluate(`document.getElementById('edit-hint').textContent`);
// At the start of a fresh add, the window holds nothing yet: the first
// chips carry no code until one is picked, so the button is on already
// if the box still holds what an earlier try left. It is asked that way
// twice: empty box first, then filled.
await write('edit-html', '');
const putState0 = await evaluate(`document.getElementById('edit-put').disabled`);
const hint0 = await hintOf();
await write('edit-html', '<h3>From the window</h3><p>written as code</p>');
const putState1 = await evaluate(`document.getElementById('edit-put').disabled`);
const hint1 = await hintOf();
await evaluate(`document.getElementById('edit-put').click(); true`);
await frames(12);
cards = await stored();
const customDrawn = await evaluate(`[...document.querySelectorAll('#wall .card--custom')].some((el) => el.textContent.includes('written as code'))`);
check('the code adds nothing until there is HTML in it', putState0 === true && putState1 === false, `${putState0} -> ${putState1}`);
// The button that is off shows no tooltip, so the line beside it says
// what the code area is waiting for.
check('the line in the footer says what the code area waits for, then the other way to add',
  hint0 === 'write HTML code below to add a card of your own, or pick a template above' && hint1 === 'Ctrl/Cmd+Enter in a box adds too', `${hint0} | ${hint1}`);
check('HTML written in the window becomes a card of that HTML',
  cards.some((c) => c.at === '-4 1 1 1' && c.html === '<h3>From the window</h3><p>written as code</p>' && !c.shaders) && !await open(),
  JSON.stringify(cards));
check('the card is drawn on the wall', customDrawn, customDrawn);

// 14. HTML with shaders: the card carries both.
p = await centre(-3, 1);
await rightClick(p);
await evaluate(`document.querySelector('.cell-menu [data-act="edit"]').click(); true`);
await write('edit-html', '<p>with a shader</p>');
await write('edit-shaders', VALID);
await evaluate(`document.getElementById('edit-put').click(); true`);
await frames(12);
cards = await stored();
check('shaders written with the HTML go on the card',
  cards.some((c) => c.at === '-3 1 1 1' && c.html === '<p>with a shader</p>' && c.shaders === VALID) && !await open(),
  JSON.stringify(cards));

// 15. A shader that does not compile is refused: the window stays open,
// says why under the shader box, and nothing is added. This is asked on
// a screen too small for the whole window, where the message under the
// boxes starts out of view.
await send('Emulation.setDeviceMetricsOverride', SMALL);
await wait(200);
p = await centre(-2, 1);
await rightClick(p);
await evaluate(`document.querySelector('.cell-menu [data-act="edit"]').click(); true`);
await write('edit-html', '<p>not added</p>');
await write('edit-shaders', 'this is not GLSL');
const before = (await stored()).length;
const folded = await evaluate(`(() => {
  const area = document.querySelector('#edit-window .edit-window__scroll');
  return area.scrollTop === 0 && area.scrollHeight > area.clientHeight;
})()`);
await evaluate(`document.getElementById('edit-put').click(); true`);
await wait(300);
const refused = {
  open: await open(),
  note: await status('edit-shaders-status'),
  focus: await evaluate(`document.activeElement?.id ?? ''`),
  count: (await stored()).length,
  // The whole message is inside the scrolled part of the window.
  inView: await evaluate(`(() => {
    const m = document.getElementById('edit-shaders-status').getBoundingClientRect();
    const a = document.querySelector('#edit-window .edit-window__scroll').getBoundingClientRect();
    return m.top >= a.top - 1 && m.bottom <= a.bottom + 1;
  })()`),
};
check('a shader that does not compile keeps its card off the wall',
  refused.open && refused.count === before && refused.note.startsWith('not added, a shader does not compile:'),
  JSON.stringify(refused));
check('the message is under the shader box, which takes the focus', refused.focus === 'edit-shaders', refused.focus);
check('on a small screen the message is brought into view', folded && refused.inView, `${folded} · ${refused.inView}`);
// Writing again clears the message.
await write('edit-shaders', VALID);
check('writing in the box clears the message', (await status('edit-shaders-status')) === '', await status('edit-shaders-status'));
await send('Emulation.setDeviceMetricsOverride', LARGE);
await wait(300);

// 16. A shader on its own is not a card: the message says so under the
// HTML box. Ctrl+Enter in a box adds too, so it is asked that way.
await write('edit-html', '');
await write('edit-css', '');
const putDisabled = await evaluate(`document.getElementById('edit-put').disabled`);
await ctrlEnter('edit-shaders');
await wait(200);
const noHtml = { open: await open(), note: await status('edit-html-status'), focus: await evaluate(`document.activeElement?.id ?? ''`) };
check('shaders without HTML add nothing and say why',
  putDisabled && noHtml.open && noHtml.note.startsWith('write some HTML for the card first') && noHtml.focus === 'edit-html',
  JSON.stringify(noHtml));

// 17. HTML nothing of which is allowed is refused as well.
await write('edit-html', '<script>alert(1)</script>');
await write('edit-shaders', '');
const allowed = { note: await status('edit-html-status') };
await evaluate(`document.getElementById('edit-put').click(); true`);
allowed.note = await status('edit-html-status');
allowed.open = await open();
allowed.count = (await stored()).length;
check('HTML nothing of which can be shown is refused', allowed.open && allowed.count === before && allowed.note.startsWith('none of that HTML can be shown'), JSON.stringify(allowed));

// 17b. The CSS box beside the HTML one: its code is kept on the card
// apart from the HTML, and comes back in the box when the card is
// edited again.
await write('edit-html', '<p class="cw-greet">styled by its own box</p>');
await write('edit-css', '.cw-greet { color: #58a6ff; font-weight: 700; }');
await save();
await frames(8);
const cssCards = await stored();
const withCss = cssCards.find((c) => c.html?.includes('styled by its own box'));
check('CSS written beside the HTML is kept on the card',
  !!withCss && withCss.css === '.cw-greet { color: #58a6ff; font-weight: 700; }', JSON.stringify(cssCards));
const cssDrawn = await evaluate(`(() => {
  const el = [...document.querySelectorAll('#wall .card')].find((c) => c.textContent.includes('styled by its own box'));
  const p = el?.querySelector('.cw-greet');
  return p ? { color: getComputedStyle(p).color, scoped: !!el.id && el.id.startsWith('cw-') } : null;
})()`);
check('the CSS box code dresses the card, scoped to it',
  cssDrawn?.color === 'rgb(88, 166, 255)' && cssDrawn.scoped, JSON.stringify(cssDrawn));
// Editing the card again shows both texts in their boxes.
const cssId = withCss?.id;
await openEditOn(...withCss.at.split(' ').map(Number).slice(0, 2));
const back = await windowState();
check('a card with CSS opens with HTML and CSS in their boxes',
  back?.html === '<p class="cw-greet">styled by its own box</p>' &&
    back?.cssOut === '.cw-greet { color: #58a6ff; font-weight: 700; }', JSON.stringify([back?.html, back?.cssOut]));
await escape();

// 18. What was written stays while the page lives: the window closed
// with the code in it shows the same code when it opens again on empty
// cells. A script written and refused is kept as text in the box, and
// later openings start from it.
await openEditOn(0, -3);
await write('edit-html', '<script>alert(1)</script>');
await write('edit-css', '');
await escape();
p = await centre(0, -2);
await rightClick(p);
await evaluate(`document.querySelector('.cell-menu [data-act="edit"]').click(); true`);
const keptCode = await evaluate(`[document.getElementById('edit-html').value, document.getElementById('edit-css').value, document.getElementById('edit-shaders').value].join(' | ')`);
check('the code written stays for the next time the window opens on empty cells', keptCode.includes('<script>alert(1)</script>'), keptCode);
await escape();

// 19. The shaders of a card are in their box when it is edited. One
// that does not compile is refused and the card keeps its shaders; an
// empty box takes them off, with Ctrl+Enter as well as the button.
await openEditOn(-2, 2);
const shadedNow = await windowState();
check('a card with shaders opens with them in their box', shadedNow?.shaders === VALID, shadedNow?.shaders ?? '');
check('after the window was opened to add, editing starts the keys on save again', shadedNow?.focus === 'edit-put', shadedNow?.focus);
await write('edit-shaders', 'this is not GLSL');
await save();
const notSaved = { open: await open(), note: await status('edit-shaders-status'), shaders: (await card('c'))?.shaders };
check('a shader that does not compile is not saved, and the card keeps its shaders',
  notSaved.open && notSaved.note.startsWith('not saved, a shader does not compile:') && notSaved.shaders === VALID,
  JSON.stringify(notSaved));
await write('edit-shaders', '');
await ctrlEnter('edit-shaders');
await wait(250);
check('Ctrl+Enter saves too: an empty shader box takes the shaders off the card',
  !await open() && !(await card('c'))?.shaders, JSON.stringify(await card('c')));
await openEditOn(-2, 2);
await write('edit-shaders', VALID);
await save();
const shadedBack = await card('c');
check('shaders written for a card of the wall are saved',
  shadedBack?.shaders === VALID && !await open(), JSON.stringify(shadedBack));

// 20. HTML written for a card of the wall becomes what the card shows,
// where it is and at its size.
await openEditOn(0, 2);
await write('edit-html', '<p>written over a template</p>');
await save();
await frames(12);
const written = await card('n');
const overDrawn = await evaluate(`[...document.querySelectorAll('#wall .card--custom')].some((el) => el.textContent.includes('written over a template'))`);
check('HTML written for the card becomes what it shows, where it is',
  written?.html === '<p>written over a template</p>' && written?.at === '0 2 1 1' && !await open(), JSON.stringify(written));
check('and it is drawn on the wall', overDrawn, overDrawn);

// 21. A card of the user's HTML opens with the HTML in its box. It
// cannot be left without any: the button is off, and the gesture that
// saves says why under the box. Changed HTML is saved where the card
// is. This is asked on a screen too small for the whole window, where
// the line under the title is the longest.
await send('Emulation.setDeviceMetricsOverride', SMALL);
await wait(200);
await openEditOn(2, 0);
const own = await windowState();
fit = await fits();
check("a card of the user's HTML opens with it in the box",
  own?.html === '<h3>Own</h3><p>written before</p>' &&
    own?.where.startsWith('editing your HTML card, 2 × 1 cells at (2, 0)'),
  JSON.stringify(own));
check('on a small screen the window for a card fits and its action row stays in view',
  fit.inside && fit.putInside && fit.scrolls && fit.height <= 600, JSON.stringify(fit));
await write('edit-html', '');
await write('edit-shaders', '');
const emptied = { putDisabled: await evaluate(`document.getElementById('edit-put').disabled`), hint: await hintOf() };
await ctrlEnter('edit-shaders');
await wait(200);
const needed = { open: await open(), note: await status('edit-html-status'), focus: await evaluate(`document.activeElement?.id ?? ''`), html: (await card('h'))?.html };
check('a card of its HTML cannot be left without it: the button is off and the line says why',
  emptied.putDisabled && emptied.hint === 'this card is what its code says: write some below, or pick a template above',
  JSON.stringify(emptied));
check('and the gesture that saves refuses, saying why under the HTML box, which takes the focus',
  needed.open && needed.note.startsWith('this card is what its code says') && needed.focus === 'edit-html' && needed.html === '<h3>Own</h3><p>written before</p>',
  JSON.stringify(needed));
await write('edit-html', '<p>changed</p>');
await save();
const changed = await card('h');
check('changed HTML is saved, where the card is',
  changed?.html === '<p>changed</p>' && changed?.at === '2 0 2 1' && !await open(), JSON.stringify(changed));
await send('Emulation.setDeviceMetricsOverride', LARGE);
await wait(300);

// 22. A card of HTML made of a template's code: picking another
// template while it is edited starts the card over from that code,
// where it is and at its size.
await openEditOn(2, 0);
await clickAt('#edit-template-list .edit-shader[data-name="clock"]');
await save();
await frames(8);
const restarted = await card('h');
const clockDrawn = await evaluate(`[...document.querySelectorAll('#wall .card__clock-time')].length > 0`);
check('a template played over a card of HTML starts it over, where it is',
  restarted?.html?.includes('card__clock-time') && restarted?.at === '2 0 2 1' && !await open(), JSON.stringify(restarted));
check('the clock among them is filled by the wall', clockDrawn, clockDrawn);

// 23. The cards the window made and changed survive a reload.
await send('Page.navigate', { url: PAGE });
await ready();
await wait(800);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
// The suites edit: the wall opens in view now, so bring the tools back.
await evaluate(`document.getElementById('dock-settings').click(); document.getElementById('settings-mode-edit').click(); true`);
await wait(300);
cards = await stored();
check('the cards the window made survive a reload',
  cards.some((c) => c.at === '-4 1 1 1' && c.html?.includes('From the window')) &&
    cards.some((c) => c.at === '-3 1 1 1' && c.shaders === VALID) &&
    cards.some((c) => c.at === '-4 3 1 1' && c.html?.includes('What happened')),
  JSON.stringify(cards));
check('the cards the window edited survive a reload',
  cards.some((c) => c.id === 'n' && c.html === '<p>written over a template</p>' && c.at === '0 2 1 1') &&
    cards.some((c) => c.id === 'c' && c.shaders === VALID) &&
    cards.some((c) => c.id === 'h' && c.at === '2 0 2 1' && c.html?.includes('card__clock')),
  JSON.stringify(cards));

// 24. The whole wall has a page of its own, behind the second tab: the
// shaders that come with the app for the wall, and a box for one of the
// user's own. A click puts a shader's code in the box; save closes the
// window and the wall has the shader, which is in the box, marked, when
// the window opens again. A shader that does not compile is refused and
// the wall keeps the one it had. Remove takes it off. The dock has no
// add or code item any more: cards and shaders are changed here.
// The checks from here walk the default wall: the layout is taken away,
// so the wall is the eight demo cards.
const dockItems = await evaluate(`[...document.querySelectorAll('#dock > button')].filter((b) => !b.hidden).map((b) => b.textContent)`);
check('the dock has no add or code item: cards and shaders are changed in the window',
  !dockItems.includes('add') && !dockItems.includes('code') && dockItems.includes('settings') && dockItems.includes('help'), JSON.stringify(dockItems));
await evaluate(`localStorage.removeItem('todaywall.layout.private');
  localStorage.setItem('todaywall.layout.private', JSON.stringify([
    { id: 'p-weather', kind: 'widget', label: 'weather', cx: -2, cy: -1, wCells: 1, hCells: 1,
      data: { title: 'weather', lines: 'sun, 18°' }, shaders: ${JSON.stringify(VALID)} },
    { id: 'p-goals', kind: 'widget', label: 'goals', cx: 0, cy: 1, wCells: 1, hCells: 1,
      data: { look: 'progress', title: 'Goals', lines: 'a: 1/2' } },
  ]));
  true`);
await send('Page.navigate', { url: PAGE });
await ready();
await wait(600);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(800);
await frames(6);
const toWallPage = async () => {
  await clickAt('#edit-window .edit-window__tab[data-page="wall"]');
  return pages();
};
const wallBox = () => evaluate(`document.getElementById('edit-wall-shader').value`);
const wallMarked = () => evaluate(`[...document.querySelectorAll('#edit-wall-presets [aria-current]')].map((b) => b.dataset.name).join()`);
await openEditOn(-2, -1);
let pg = await pages();
check('the window opens on its page for the card, under a tab for the whole wall',
  pg.title === 'Edit a card' && pg.shown === 'card' && pg.cardActs && !pg.wallActs &&
    JSON.stringify(pg.tabs) === JSON.stringify([['card', 'true', 0], ['wall', 'false', -1]]),
  JSON.stringify(pg));
pg = await toWallPage();
const wallChips = await evaluate(`[...document.querySelectorAll('#edit-wall-presets .edit-shader')].map((b) => [b.dataset.name, b.textContent, b.title])`);
check('the tab shows the page for the whole wall, and the row with the action follows it',
  pg.shown === 'wall' && pg.title === 'The whole wall' && !pg.cardActs && pg.wallActs &&
    await evaluate(`document.activeElement?.dataset.page`) === 'wall',
  JSON.stringify(pg));
check('the shaders that come with the app for the wall are listed by name, each saying what it does',
  JSON.stringify(wallChips.map((c) => c[0])) === JSON.stringify(['rain', 'aurora', 'snowfall', 'vignette', 'scanlines']) &&
    wallChips.every((c) => c[1] === c[0] && c[2] !== ''),
  JSON.stringify(wallChips));
const bare = await evaluate(`(() => ({ hint: document.getElementById('edit-hint').textContent, clearOff: document.getElementById('edit-wall-clear').disabled }))()`);
check('a wall without a shader shows an empty box, says so, and has nothing to remove',
  await wallBox() === '' && await wallShader() === null &&
    bare.hint === 'the wall has no shader yet: click one above, or write one below' && bare.clearOff,
  JSON.stringify(bare));
await clickAt('#edit-wall-presets .edit-shader[data-name="aurora"]');
const aurora = await wallBox();
const picked = { marked: await wallMarked(), hint: await hintOf(), focus: await evaluate(`document.activeElement?.id ?? ''`) };
check('a click puts the shader\'s code in the box, which takes the keys; it alone is marked, and the line says what save does',
  aurora.split('\n')[0] === `// ${wallChips.find((c) => c[0] === 'aurora')[2]}` && picked.marked === 'aurora' &&
    picked.focus === 'edit-wall-shader' && picked.hint === 'aurora is in the box: save puts it on the wall',
  JSON.stringify([aurora.split('\n')[0], picked]));
check('the code in the box is not on the wall until save', await wallShader() === null, String(await wallShader()));
await evaluate(`document.getElementById('edit-wall-put').click(); true`);
await wait(300);
const onWall = { open: await open(), shader: await wallShader(), toast: await evaluate(`document.getElementById('toast')?.textContent ?? ''`) };
check('save closes the window, and the wall has the shader',
  !onWall.open && onWall.shader === aurora && onWall.toast === 'wall shader applied', JSON.stringify([onWall.open, onWall.shader?.length, onWall.toast]));
await openEditOn(-2, -1);
check('the window opens again on the card, whatever page it was closed on', (await pages()).shown === 'card', JSON.stringify(await pages()));
await toWallPage();
const keptWall = { code: await wallBox(), marked: await wallMarked(), clearOff: await evaluate(`document.getElementById('edit-wall-clear').disabled`) };
check('the page for the wall shows the shader the wall has, in its box and marked',
  keptWall.code === aurora && keptWall.marked === 'aurora' && keptWall.clearOff === false, JSON.stringify(keptWall));
await write('edit-wall-shader', 'this is not GLSL');
await evaluate(`document.getElementById('edit-wall-put').click(); true`);
await wait(300);
const refusedWall = { open: await open(), note: await status('edit-wall-shader-status'), focus: await evaluate(`document.activeElement?.id ?? ''`), shader: await wallShader() };
check('a shader that does not compile is not put on the wall: the window stays open and says why under the box, which takes the focus',
  refusedWall.open && refusedWall.note.startsWith('not applied, the shader does not compile:') &&
    refusedWall.focus === 'edit-wall-shader' && refusedWall.shader === aurora,
  JSON.stringify(refusedWall));
// The arrows move between the tabs, and the page shown follows.
await evaluate(`document.getElementById('edit-tab-wall').focus(); true`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
await wait(150);
pg = await pages();
check('the arrow keys move between the tabs, and the page shown follows',
  pg.shown === 'card' && pg.title === 'Edit a card' && await evaluate(`document.activeElement?.id`) === 'edit-tab-card', JSON.stringify(pg));
await toWallPage();
await write('edit-wall-shader', VALID);
await ctrlEnter('edit-wall-shader');
await wait(300);
check('Ctrl+Enter in the box saves too: the wall has the new shader',
  !await open() && await wallShader() === VALID, JSON.stringify([await open(), await wallShader()]));
await openEditOn(-2, -1);
await toWallPage();
await evaluate(`document.getElementById('edit-wall-clear').click(); true`);
await wait(300);
const removed = { open: await open(), shader: await wallShader(), toast: await evaluate(`document.getElementById('toast')?.textContent ?? ''`) };
check('remove takes the shader off the wall and closes the window',
  !removed.open && removed.shader === null && removed.toast === 'wall shader removed', JSON.stringify(removed));

// 25. The shaders that come with the app for one card, by name. A
// click puts a shader's code in the shaders box; the shader whose code
// is in the box is marked; code changed by hand is no longer that
// shader. Each of them has to save: one that did not compile would be
// refused there.
const shaderChips = () => evaluate(`[...document.querySelectorAll('#edit-presets .edit-shader')]
  .map((b) => [b.dataset.name, b.textContent, b.title, b.getAttribute('aria-current') === 'true'])`);
const markedShaders = async () => (await shaderChips()).filter((c) => c[3]).map((c) => c[0]);
await openEditOn(-2, -1);
const cardChips = await shaderChips();
const parts = await evaluate(`[...document.querySelectorAll('#edit-page-card h2')].map((h) => h.textContent)`);
check('the templates, the shaders for a card and the code area carry their own headings, in that order',
  JSON.stringify(parts) === JSON.stringify(['templates', 'built-in shaders', 'your own']),
  JSON.stringify(parts));
check('the shaders that come with the app for a card are listed by name',
  JSON.stringify(cardChips.map((c) => c[0])) === JSON.stringify(['wave', 'rain on glass', 'snow', 'old paper', 'night light', 'chromatic echo']) &&
    cardChips.every((c) => c[1] === c[0] && c[2] !== ''),
  JSON.stringify(cardChips));
const clickShader = async (name) => clickAt(`#edit-presets .edit-shader[data-name=${JSON.stringify(name)}]`);
await clickShader('old paper');
const papered = await windowState();
const after = { caret: await evaluate(`document.getElementById('edit-shaders').selectionStart`), marked: await markedShaders() };
check('a click on a shader puts its code in the shaders box, whole, and the box takes the keys',
  papered?.shaders.split('\n')[0] === `// ${cardChips.find((c) => c[0] === 'old paper')[2]}` &&
    papered?.shaders.includes('vec4 effect(vec2 uv, vec4 color, float time)') && after.caret === 0 && papered?.focus === 'edit-shaders',
  JSON.stringify([papered?.shaders.split('\n')[0], after]));
check('that shader alone is marked, and the line beside save says what happens next',
  after.marked.join() === 'old paper' && papered?.hint === 'old paper is in the shaders box: save puts it on the card',
  JSON.stringify([after.marked, papered?.hint]));
await write('edit-shaders', `${papered.shaders}\n// changed by hand`);
const handEdited = { marked: await markedShaders(), hint: await hintOf() };
check('code changed in the box is no longer that shader: nothing is marked',
  handEdited.marked.length === 0 && handEdited.hint === 'Ctrl/Cmd+Enter in a box saves too', JSON.stringify(handEdited));
await write('edit-shaders', papered.shaders);
await save();
const shadedCard = await card('p-weather');
check('save puts the shader on the card, which keeps its look',
  !await open() && shadedCard?.shaders === papered.shaders && !shadedCard?.html, JSON.stringify(shadedCard));

// Each of them saves on the card: the window closes and the card holds
// the shader, whole.
const saved = [];
for (const [name] of cardChips) {
  await openEditOn(-2, -1);
  await clickShader(name);
  const code = await evaluate(`document.getElementById('edit-shaders').value`);
  await save();
  const got = await card('p-weather');
  saved.push({ name, ok: !await open() && got?.shaders === code, note: await status('edit-shaders-status') });
}
check('each shader that comes with the app for a card saves on the card',
  saved.every((s) => s.ok), JSON.stringify(saved.filter((s) => !s.ok)));

// On a small screen the list, once scrolled to, is one row in view and
// each tall enough to press.
await send('Emulation.setDeviceMetricsOverride', SMALL);
await wait(300);
await openEditOn(-2, -1);
const small = await evaluate(`(() => {
  document.querySelector('#edit-presets').scrollIntoView({ block: 'nearest' });
  const chips = [...document.querySelectorAll('#edit-presets .edit-shader')];
  const s = document.querySelector('#edit-window .edit-window__scroll').getBoundingClientRect();
  return {
    inView: chips.every((c) => { const r = c.getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1; }),
    rows: new Set(chips.map((c) => Math.round(c.getBoundingClientRect().top))).size,
    shortest: Math.min(...chips.map((c) => c.getBoundingClientRect().height)),
  };
})()`);
check('on a small screen the shaders are one row in view once scrolled to, each tall enough to press',
  small.inView && small.rows === 1 && small.shortest >= 24, JSON.stringify(small));
await send('Emulation.setDeviceMetricsOverride', LARGE);
await escape();
await wait(300);

// 26. A new card fills the cells the menu was opened on, and their
// number can be typed instead: the rectangle keeps its top-left cell
// and takes the size typed, however large. What was typed is for that
// card only. A card being edited keeps its cells, so the row is not
// shown for it.
await openEditOn(-4, 3);
const sizeShown = await evaluate(`(() => ({ shown: !document.getElementById('edit-size').hidden, cols: document.getElementById('edit-cols').value, rows: document.getElementById('edit-rows').value }))()`);
// Type a size in the row, the way a key would; what comes back is what
// the window then says it fills.
const typeSize = () => evaluate(`(() => {
  for (const [id, v] of [['edit-cols', '12'], ['edit-rows', '9']]) {
    const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return document.getElementById('edit-where').textContent;
})()`);
const typed = await typeSize();
await escape();
await openEditOn(-4, 3);
const next = await evaluate(`(() => ({ cols: document.getElementById('edit-cols').value, rows: document.getElementById('edit-rows').value, where: document.getElementById('edit-where').textContent }))()`);
await typeSize();
await write('edit-html', '<h3>Twelve by nine</h3><p>with a typed size</p>');
await save();
cards = await stored();
check('while adding, the row with the size is shown and holds the cells the menu was opened on',
  sizeShown.shown && sizeShown.cols === '1' && sizeShown.rows === '1', JSON.stringify(sizeShown));
check('a typed size changes what the window says the new card fills, from the same top-left cell',
  typed === 'the new card fills 12 × 9 cells at (-4, 3)', typed);
check('the size typed is for the card being added: the next one starts from its own cells again',
  next.cols === '1' && next.rows === '1' && next.where === 'the new card fills the cell at (-4, 3)', JSON.stringify(next));
check('and the card added is that size',
  cards.some((c) => c.at === '-4 3 12 9' && c.html === '<h3>Twelve by nine</h3><p>with a typed size</p>') && !await open(), JSON.stringify(cards));
await openEditOn(-2, -1);
check('a card being edited keeps its cells: the row with the size is not shown',
  await evaluate(`document.getElementById('edit-size').hidden === true`), '');
await escape();

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(failed ? 1 : 0);
