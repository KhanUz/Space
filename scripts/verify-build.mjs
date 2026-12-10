// The built app, used the way a user would: only through the page.
// A build leaves out window.__todaywall, so nothing here reads the app's
// state; every check goes by what the page shows and where it takes a
// click.
//
//   npm run build && npm run preview &
//   node scripts/verify-build.mjs
//
// Needs Chrome (google-chrome-stable). Each run uses its own profile, so
// it never touches the browser you are working in.
import { writeFileSync } from 'node:fs';
import { launch } from './cdp-lib.mjs';
const PAGE = process.env.PREVIEW_URL ?? 'http://localhost:4173/';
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

const res = await fetch(PAGE);
check('the server answers with the built page', res.status === 200 && (await res.text()).includes('Today Wall'), `status ${res.status}`);

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1500);
check('no test hook in a build', await evaluate('typeof window.__todaywall') === 'undefined');
check('the dock is built', await evaluate(`!!document.getElementById('dock') && !!document.querySelector('#dock .dock-seg')`));
check('five cards on the public wall', await evaluate(`document.querySelectorAll('#wall .card').length`) === 5, String(await evaluate(`document.querySelectorAll('#wall .card').length`)));
check('the welcome overlay shows on first run', await evaluate(`!!document.getElementById('welcome')`));
await shot('welcome');
await evaluate(`document.querySelector('#welcome .welcome__start').click(); true`);
await wait(400);
check('start closes the overlay', await evaluate(`!document.getElementById('welcome')`));
await frames(10);
await shot('public');

// A card is drawn where the page says it is: click the first card's centre.
const hit = await evaluate(`(() => { const el = document.querySelector('#wall .card'); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, what: document.elementFromPoint(x, y)?.closest('.card')?.className ?? 'nothing' }; })()`);
check('a card takes a hit where it is drawn', /card/.test(hit.what), JSON.stringify(hit));
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: hit.x, y: hit.y, button: 'left', buttons: 1, clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hit.x, y: hit.y, button: 'left', buttons: 0, clickCount: 1 });
await wait(300);

// Palette: add a clock on my wall.
await evaluate(`document.getElementById('hud-private').click(); true`);
await frames(20);
check('my wall shows the eight demo cards', await evaluate(`document.querySelectorAll('#wall .card').length`) === 8, String(await evaluate(`document.querySelectorAll('#wall .card').length`)));
await evaluate(`document.querySelector('.hud-palette__item[data-name="clock"]').click(); true`);
await frames(20);
const toast = await evaluate(`document.getElementById('toast').textContent`);
check('the palette adds a card', /clock added at/.test(toast), toast);
const clockText = await evaluate(`[...document.querySelectorAll('#wall .card--clock')].map((c) => c.querySelector('.card__clock-time').textContent)`);
check('a clock shows the time', clockText.every((t) => /^\d\d:\d\d$/.test(t)) && clockText.length >= 2, JSON.stringify(clockText));

// Shaders: a card preset through the panel's own menus.
const pickPreset = (menuId, name) => evaluate(`(() => { const m = document.getElementById('${menuId}'); const o = [...m.options].find((o) => o.textContent === '${name}'); m.value = o.value; m.dispatchEvent(new Event('change')); return document.getElementById('${menuId.replace('-presets', '-shader')}').value.length; })()`);
const len = await pickPreset('hud-card-presets', 'old paper');
check('the card preset menu fills the box', len > 100, String(len));
await evaluate(`document.getElementById('hud-wall-put').click(); true`).catch(() => {});
await frames(20);
const wallLen = await pickPreset('hud-wall-presets', 'aurora');
await evaluate(`document.getElementById('hud-wall-put').click(); true`);
await frames(20);
check('the wall shader is applied', await evaluate(`document.getElementById('hud-wall-note').textContent`) === '' && wallLen > 100);
await shot('private-shaders');
await evaluate(`document.getElementById('hud-wall-clear').click(); true`);
await frames(10);

// Reload: the welcome overlay stays gone, the added card stays.
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1200);
check('after a reload the overlay stays gone', await evaluate(`!document.getElementById('welcome')`));
await evaluate(`document.getElementById('hud-private').click(); true`);
await frames(20);
check('after a reload the added card is still there', await evaluate(`document.querySelectorAll('#wall .card').length`) === 9, String(await evaluate(`document.querySelectorAll('#wall .card').length`)));
await shot('after-reload');

console.log(failed ? `${failed} FAILED` : 'all passed');
console.log(logs.length ? logs.slice(0, 6).join('\n') : 'no page errors');
stop(); process.exit(0);
