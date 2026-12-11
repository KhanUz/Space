// Wall render timing, headless Chrome (software raster, the iGPU-ish
// path this machine has).
//
//   npm run build && npx vite preview --port 4173 &
//   node scripts/measure.mjs
//
// Opens the built page, applies a wall shader the way a user would (in
// the edit window: the code in the box, then save), and counts paints in three states:
// no shader, a still shader (vignette — never reads time), and an
// animated shader (rain — reads time). A still shader cannot change
// after its first frame, so a wall that sleeps asks for almost no
// paints in its window; ~60/s there means the wall redraws forever.
// The animated number is the sanity check that the wall still animates.
// Headless SwiftShader sits far from a real desktop, so the counts are
// for comparing runs on the same machine, not absolute claims.
import { launch } from './cdp-lib.mjs';
const PAGE = process.env.PREVIEW_URL ?? 'http://localhost:4173/';
const STILL = `vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  float d = distance(uv, vec2(0.5)) * 1.4142;
  c.rgb *= 1.0 - smoothstep(0.45, 1.0, d) * 0.6;
  return c;
}`;
const ANIMATED = `float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
vec4 effect(vec2 uv, vec4 color, float time) {
  vec4 c = pick(uv);
  vec2 cell = floor(uv * vec2(60.0, 30.0));
  float speed = 0.4 + hash(cell) * 0.6;
  float y = fract(uv.y * 30.0 + time * speed);
  float streak = step(0.82, hash(cell)) * (1.0 - y) * step(y, 0.35);
  c.rgb += streak * 0.35;
  return c;
}`;
const { send, evaluate, wait, frames, stop } = await launch({ width: 1280, height: 800 });

await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1500);
await evaluate(`const b = document.querySelector('#welcome .welcome__start'); if (b) b.click(); true`);
await wait(600);
// The cell menu opens on my wall only, so the shader is measured there.
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
// The wall is still moving to mine for a moment, and a click there
// opens no menu: let it come to rest.
await frames(10);

// Count paints from the page: the hook wraps the app's own handler and
// reads nothing from it.
await evaluate(`
  const wall = document.getElementById('wall');
  const orig = wall.onpaint;
  wall.__paints = 0;
  wall.onpaint = (e) => { wall.__paints++; orig(e); };
  window.__read = () => wall.__paints;
  window.__mark = () => { window.__t0 = window.__read(); };
  window.__took = () => window.__read() - window.__t0;
  true
`);

// Apply a shader through the edit window, the way a user would: the
// menu's edit on a free cell, the page for the whole wall, the code in
// the box, save. The window closes once the wall has the shader; null
// takes the shader off, or only closes the window when the wall has
// none to take off, since remove is off then.
const cell = await evaluate(`(() => {
  const r = document.getElementById('wall').getBoundingClientRect();
  return { x: r.left + r.width / 2 - 3.5 * 161.8, y: r.top + r.height / 2 + 3.5 * 100 };
})()`);
const applyShader = async (code) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cell.x, y: cell.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cell.x, y: cell.y, button: 'right', buttons: 2, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cell.x, y: cell.y, button: 'right', buttons: 0, clickCount: 1 });
  // The menu comes with its next frame.
  let menu = false;
  for (let i = 0; i < 20 && !menu; i++) { await wait(100); menu = await evaluate(`!!document.querySelector('.cell-menu [data-act="edit"]')`); }
  if (!menu) throw new Error('the cell menu did not open: nothing to click edit on');
  await evaluate(`document.querySelector('.cell-menu [data-act="edit"]').click(); true`);
  await wait(200);
  await evaluate(`document.querySelector('#edit-window .edit-window__tab[data-page="wall"]').click(); true`);
  await wait(100);
  if (code === null) await evaluate(`(() => { const b = document.getElementById('edit-wall-clear'); if (b.disabled) document.getElementById('edit-close').click(); else b.click(); return true; })()`);
  else await evaluate(`(() => { document.getElementById('edit-wall-shader').value = ${JSON.stringify(code)}; document.getElementById('edit-wall-put').click(); return true; })()`);
  await wait(300);
  return evaluate(`!!document.getElementById('edit-window')`);
};

const states = [];
for (const [name, code] of [
  ['no shader', null],
  ['still shader', STILL],
  ['animated shader', ANIMATED],
]) {
  const leftOpen = await applyShader(code);
  await wait(400); // let the apply settle and its first frames pass
  await evaluate(`window.__mark(); true`);
  await wait(2000);
  const took = await evaluate(`window.__took()`);
  states.push(`${name.padEnd(17)}: ${String(took).padStart(4)} paints in 2.0 s  (${(took / 2).toFixed(1)})/s${leftOpen ? '  [the window stayed open: the shader was not applied]' : ''}`);
}
console.log(states.join('\n'));
stop();
