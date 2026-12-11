// The shaded view tab: a card with shaders opened with ?view= keeps its
// shaders in the URL and is drawn through them in the tab.
//
//   PREVIEW_URL=http://localhost:4173/ node scripts/verify-view-shader.mjs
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
// A wall with one shaded card: a blue wash that pulses with time (plain
// `sin` — the shader is GLSL, not JS).
const shader = 'vec4 effect(vec2 uv, vec4 color, float time) { vec4 c = pick(uv); c.rgb = vec3(0.2, 0.5, 1.0) * (0.5 + 0.5 * sin(time)); return c; }';
await evaluate(`(() => {
  const b = document.querySelector('#welcome .welcome__start'); if (b) b.click();
  localStorage.setItem('todaywall.layout.private', JSON.stringify([
    { id: 'shaded', kind: 'widget', label: 'weather', cx: -2, cy: -1, wCells: 1, hCells: 1,
      data: { theme: 'sunny', title: 'Weather', value: '22°', lines: 'Clear\\nWind 2 m/s' },
      shaders: ${JSON.stringify(shader)} },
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
const mouse = (type, x, y, button = 'left') =>
  send('Input.dispatchMouseEvent', { type, x, y, button, buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });

// 1. The view action on the shaded card puts the shaders in the URL.
// The menu is a right click's: a left click only selects.
const p = await centre(-2, -1);
await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y);
await wait(250);
check('a left click on a card opens no menu',
  !await evaluate(`!!document.querySelector('.cell-menu')`));
await mouse('mousePressed', p.x, p.y, 'right'); await mouse('mouseReleased', p.x, p.y, 'right');
await wait(250);
const opened = await evaluate(`(() => {
  let url = '';
  const orig = window.open;
  window.open = (u) => { url = String(u); return null; };
  document.querySelector('.cell-menu [data-act="view"]').click();
  window.open = orig;
  return url;
})()`);
check('view puts the shaders in the URL', opened.includes('%22shaders%22'), opened.slice(0, 150));

// 2. Open it in this tab: the shaded path keeps the canvas and the card
// becomes its drawable child, drawn through the shader.
if (opened) {
  await send('Page.navigate', { url: new URL(opened, PAGE).href });
  for (let i = 0; i < 80; i++) { if (await evaluate(`!!document.querySelector('.view-pin')`)) break; await wait(100); }
  await wait(1000);
  const v = await evaluate(`(() => {
    const inCanvas = document.querySelector('canvas#wall > .card');
    return {
      canvasKept: !!document.getElementById('wall'),
      cardInCanvas: !!inCanvas,
      drawable: inCanvas?.hasAttribute('drawable') ?? false,
      isDrawn: inCanvas?.classList.contains('is-drawn') ?? false,
      view: document.body.classList.contains('is-view'),
    };
  })()`);
  check('the shaded card is a drawable child of the kept canvas',
    v.canvasKept && v.cardInCanvas && v.drawable && v.view, JSON.stringify(v));

  // 3. The shader animates, so two frames of the canvas differ: the GLSL
  // pass really draws. The strip is the middle of the tab, where the card
  // quad sits.
  const strip = async () => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 500, y: 400, width: 300, height: 60, scale: 1 } });
    return Buffer.from(data, 'base64').toString('base64');
  };
  await frames(4);
  const before = await strip();
  await wait(700);
  const after = await strip();
  check('the shader draws and animates in the tab', before !== after,
    `frames ${before === after ? 'identical' : 'differ'}`);
} else {
  check('view puts the shaders in the URL', false, 'no view URL');
}

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(failed ? 1 : 0);
