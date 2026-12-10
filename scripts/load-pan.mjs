// Pan FPS on the seeded wall, headless Chrome (software raster).
//
//   npm run build
//   DATA_DIR=... PORT=3199 DIST_DIR=dist/client node src/server/src/index.ts &
//   DATA_DIR=... node scripts/seed.mjs
//   PREVIEW_URL=http://127.0.0.1:3199/ node scripts/load-pan.mjs
//
// Real pointer drags on the canvas, paints counted the way measure.mjs
// counts them; the numbers go into DECISIONS.md for the M6 load check.
import { launch } from './cdp-lib.mjs';
const PAGE = process.env.PREVIEW_URL ?? 'http://127.0.0.1:3199/';
const { send, evaluate, wait, stop } = await launch({ width: 1280, height: 800 });

await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: PAGE });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(1200);
await evaluate(`document.querySelector('#welcome .welcome__start')?.click(); true`);
await wait(400);

// Count paints the way measure.mjs does: wrap the app's own handler.
await evaluate(`
  const wall = document.getElementById('wall');
  wall.__paints = 0;
  const orig = wall.onpaint;
  wall.onpaint = (e) => { wall.__paints++; orig(e); };
  window.__read = () => wall.__paints;
  window.__mark = () => { window.__t0 = window.__read(); window.__t0ms = performance.now(); };
  window.__took = () => ({ paints: window.__read() - window.__t0, ms: performance.now() - window.__t0ms });
  true
`);

const pan = (dx, dy, steps) => evaluate(`(async () => {
  const c = document.getElementById('wall');
  c.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, clientX: 640, clientY: 400, button: 0, bubbles: true }));
  for (let i = 1; i <= ${steps}; i++) {
    c.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: 640 + ${dx} * i / ${steps}, clientY: 400 + ${dy} * i / ${steps}, bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  }
  c.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, clientX: ${640 + dx}, clientY: ${400 + dy}, bubbles: true }));
})(); true`);

// A long gesture across the dense band, 10 times.
const scores = [];
for (let rep = 0; rep < 10; rep++) {
  await evaluate(`window.__mark(); true`);
  await pan(600, 300, 60);
  await wait(150);
  const took = await evaluate(`window.__took()`);
  const fps = took.paints / (took.ms / 1000);
  scores.push(fps);
  console.log(`rep ${rep}: ${took.paints} paints / ${Math.round(took.ms)} ms = ${fps.toFixed(1)} paints/s`);
}
const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
console.log(`average: ${avg.toFixed(1)} paints/s`);
stop();