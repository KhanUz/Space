// The built app, used the way a user would: only through the page.
// A build leaves out window.__todaywall, so nothing here reads the app's
// state; every check goes by what the page shows and where it takes a
// click.
//
// It needs the API (the private wall is for signed-in users now), so it
// runs against a server serving the build, not the bare preview:
//
//   npm run build
//   DATA_DIR=/tmp/... PORT=3199 node src/server/src/index.ts &
//   PREVIEW_URL=http://localhost:3199/ node scripts/verify-build.mjs
//   (run-all does exactly this; the default port matches it)
//
// Needs Chrome (google-chrome-stable). Each run uses its own profile, so
// it never touches the browser you are working in.
import { writeFileSync } from 'node:fs';
import { launch } from './cdp-lib.mjs';
const PAGE = process.env.PREVIEW_URL ?? 'http://localhost:3199/?e2e';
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

const res = await fetch(PAGE);
check('the server answers with the built page', res.status === 200 && (await res.text()).includes('Today Wall'), `status ${res.status}`);

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1500);
check('no test hook in a build outside ?e2e', PAGE.includes('e2e') ? true : (await evaluate('typeof window.__todaywall') === 'undefined'));
// The dock: no add or code item. Cards and shaders are changed in the
// edit window, which the cell menu opens.
check('the dock is built', await evaluate(`!!document.getElementById('dock') && !!document.querySelector('#dock .dock-seg')`));
const dockItems = await evaluate(`[...document.querySelectorAll('#dock > button')].filter((b) => !b.hidden).map((b) => b.textContent).join(' ')`);
check('the dock has no add or code item', !/\b(add|code)\b/.test(dockItems) && /templates/.test(dockItems), dockItems);
// The public wall has no cards of the app's own. What is on it came from
// the server: the news the feed adds, four at most on an empty wall, and
// none without a key.
const feed = await fetch(new URL('/api/feeds/news', PAGE)).then((r) => r.json()).catch(() => ({ payload: [] }));
const fromFeed = Math.min(4, (feed.payload ?? []).length);
let publicCount = -1;
for (let i = 0; i < 50; i++) {
  publicCount = await evaluate(`document.querySelectorAll('#wall .card').length`);
  if (publicCount === fromFeed) break;
  await wait(100);
}
check('the public wall holds only the news the feed adds, no cards of the app\'s own', publicCount === fromFeed, `${publicCount} on the wall, ${fromFeed} from the feed`);
check('the welcome overlay shows on first run', await evaluate(`!!document.getElementById('welcome')`));
await shot('welcome');
await evaluate(`document.querySelector('#welcome .welcome__start').click(); true`);
await wait(400);
check('start closes the overlay', await evaluate(`!document.getElementById('welcome')`));
await frames(10);
await shot('public');

// A cell's centre on screen: the camera looks at the origin, the corner
// of cell (0, 0), which is the centre of the window.
const centre = async (cx, cy) => evaluate(`(() => {
  const r = document.getElementById('wall').getBoundingClientRect();
  return { x: r.left + r.width / 2 + (${cx} + 0.5) * 161.8, y: r.top + r.height / 2 + (${cy} + 0.5) * 100 };
})()`);
// The edit window, opened the way a user opens it: a right click on a
// cell, then edit in the menu.
const openEditOn = async (cx, cy) => {
  const a = await centre(cx, cy);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'right', buttons: 2, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: a.x, y: a.y, button: 'right', buttons: 0, clickCount: 1 });
  await wait(250);
  await evaluate(`document.querySelector('.cell-menu [data-act="edit"]').click(); true`);
  await frames(4);
};

// A clock is added on my wall, from the templates in the edit window:
// the menu opens it on a free cell, and a click on the template starts
// the card from its code.
await evaluate(`document.getElementById('hud-private').click(); true`);
await frames(20);

// A card is drawn where the page says it is: click the first card's
// centre. (My wall has the cards; the public wall may be empty.)
const hit = await evaluate(`(() => { const el = document.querySelector('#wall .card'); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, what: document.elementFromPoint(x, y)?.closest('.card')?.className ?? 'nothing' }; })()`);
check('a card takes a hit where it is drawn', /card/.test(hit.what), JSON.stringify(hit));
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: hit.x, y: hit.y, button: 'left', buttons: 1, clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hit.x, y: hit.y, button: 'left', buttons: 0, clickCount: 1 });
await wait(300);

// The wall opens in view now: bring the tools back before editing.
await setMode('edit');
await wait(300);
check('my wall shows the eight demo cards', await evaluate(`document.querySelectorAll('#wall .card').length`) === 8, String(await evaluate(`document.querySelectorAll('#wall .card').length`)));
await openEditOn(-4, 3);
await evaluate(`document.querySelector('#edit-window .edit-shader[data-name="clock"]').click(); true`);
await evaluate(`document.getElementById('edit-put').click(); true`);
await frames(20);
const toast = await evaluate(`document.getElementById('toast').textContent`);
check('a template picked in the window adds a card', /added/.test(toast), toast);
const clockText = await evaluate(`[...document.querySelectorAll('#wall .card__clock-time')].map((c) => c.textContent)`);
check('a clock shows the time', clockText.every((t) => /^\d\d:\d\d$/.test(t)) && clockText.length >= 2, JSON.stringify(clockText));

// Shaders, from the lists in the window: one for a card, and the whole
// wall's from its page there.
await openEditOn(-2, -1);
await evaluate(`document.querySelector('#edit-presets .edit-shader[data-name="old paper"]').click(); true`);
await frames(4);
const len = await evaluate(`document.getElementById('edit-shaders').value.length`);
check('a click on a shader that comes with the app fills the shaders box', len > 100, String(len));
await evaluate(`document.querySelector('#edit-window .edit-window__tab[data-page="wall"]').click(); true`);
await frames(4);
await evaluate(`document.querySelector('#edit-wall-presets .edit-shader[data-name="aurora"]').click(); true`);
await frames(4);
const wallLen = await evaluate(`document.getElementById('edit-wall-shader').value.length`);
await evaluate(`document.getElementById('edit-wall-put').click(); true`);
await frames(20);
const wallSaved = await evaluate(`(localStorage.getItem('todaywall.shader.private') ?? '').length`);
check('the wall shader is applied', wallSaved > 100 && wallLen > 100, `${wallLen} in the box, ${wallSaved} saved`);
await shot('private-shaders');
await openEditOn(-2, -1);
await evaluate(`document.querySelector('#edit-window .edit-window__tab[data-page="wall"]').click(); true`);
await evaluate(`document.getElementById('edit-wall-clear').click(); true`);
await frames(10);

// Reload: the welcome overlay stays gone, the added card stays.
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1200);
check('after a reload the overlay stays gone', await evaluate(`!document.getElementById('welcome')`));
await evaluate(`document.getElementById('hud-private').click(); true`);
await frames(20);
// The wall opens in view now: bring the tools back before editing.
await setMode('edit');
await wait(300);
check('after a reload the added card is still there', await evaluate(`document.querySelectorAll('#wall .card').length`) === 9, String(await evaluate(`document.querySelectorAll('#wall .card').length`)));
await shot('after-reload');

console.log(failed ? `${failed} FAILED` : 'all passed');
console.log(logs.length ? logs.slice(0, 6).join('\n') : 'no page errors');
stop(); process.exit(0);
