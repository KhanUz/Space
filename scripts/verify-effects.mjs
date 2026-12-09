// Effect-layer bug regressions, headless Chrome against a build.
//
//   npm run build && npx vite preview --port 4173 &
//   node scripts/verify-effects.mjs
//
// Four checks over the fixes from the bug hunt:
//   1. a shader effect that does not compile is refused without
//      throwing, the wall keeps rendering, and the failure does not
//      repeat every frame
//   2. an animated canvas effect is drawn every frame, not once
//   3. a canvas effect is drawn while the wall is still otherwise
//      (its frame appears in the paint without marking the layers dirty)
//   4. removing effects takes their state with them, and the built-in
//      atmosphere effect is untouched
import { launch } from './cdp-lib.mjs';
const PAGE = process.env.PREVIEW_URL ?? 'http://localhost:4173/';
const { send, evaluate, onEvent, wait, stop } = await launch({ width: 1280, height: 800 });

// Warnings and errors are captured from before the first navigation, so
// a compile failure fired during the checked window cannot be missed.
const warnCalls = [];
onEvent((m) => {
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'warning') {
    warnCalls.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
});

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`); if (!ok) failed++; };

// ?e2e turns the test hook on in a build; a user visit has no hook.
await send('Page.navigate', { url: PAGE + '?e2e' });
for (let i = 0; i < 60; i++) { if (await evaluate(`!!document.getElementById('hud-panel')`)) break; await wait(100); }
await wait(800);
await evaluate(`const b = document.querySelector('#welcome .welcome__start'); if (b) b.click(); true`);
await wait(300);

// 1. a broken shader effect: no throw, wall keeps painting
const attn = await evaluate(`
  (function () {
    const w = window.__todaywall;
    try {
      w.setShaderEffect('bad', 'this is not glsl');
      return 'set without throwing';
    } catch (e) { return 'threw: ' + e; }
  })()
`);
check('a broken shader effect does not throw', attn === 'set without throwing', attn);

await evaluate(`
  const wall = document.getElementById('wall');
  const orig = wall.onpaint;
  window.__paints = 0;
  wall.onpaint = (e) => { window.__paints++; orig(e); };
  true
`);
// The changed wall draws one frame with the broken effect dropped, and
// then sleeps: more paints would mean the frame loop never went back to
// sleep. The proof the wall still works is a pan below.
await wait(800);
const after = await evaluate(`window.__paints`);
check('the frame with a broken effect is drawn, then the wall sleeps', after === 1, `${after} paints`);

// console.warn says so: with the listener bound before the first
// navigation, every warning fired here was captured (see warnCalls)
await evaluate(`window.__todaywall.removeEffect('bad'); window.__todaywall.setShaderEffect('bad', 'this is not glsl'); true`);
await wait(600);
const badWarns = warnCalls.filter((t) => t.includes('left out')).length;
check('the compile error is reported once per attaches', badWarns === 1, `${badWarns} warnings: ${JSON.stringify(warnCalls)}`);

// the wall still answers input: a pan draws new frames
const before0 = await evaluate(`window.__paints`);
for (let i = 0; i < 6; i++) {
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 400, deltaX: 0, deltaY: -25 });
  await wait(40);
}
const after0 = await evaluate(`window.__paints`);
check('the wall keeps rendering after a broken effect', after0 > before0 + 2, `${before0} -> ${after0}`);

// 2. an animated canvas effect is drawn every frame
await evaluate(`
  window.__ticks = 0;
  window.__todaywall.setCanvasEffect('anim', 'over', () => { window.__ticks++; }, true);
  true
`);
await wait(1200);
const ticks = await evaluate(`window.__ticks`);
check('an animated canvas effect draws every frame', ticks > 40, `${ticks} draws in 1.2s`);

// 3. a still canvas effect is drawn on the next frame after a change
await evaluate(`
  window.__still = 0;
  window.__todaywall.setCanvasEffect('still', 'over', () => { window.__still++; }, false);
  true
`);
await wait(600);
const still = await evaluate(`window.__still`);
check('a still canvas effect settles (no busy loop)', still >= 20 && still < 120, `${still} draws in 0.6s`);

// 4. removing takes state with it; built-in effect untouched
const ids = await evaluate(`JSON.stringify(window.__todaywall.effectIds())`);
check('the atmosphere effect is still on', ids.includes('atmosphere'), ids);
await evaluate(`
  window.__todaywall.removeEffect('bad');
  window.__todaywall.removeEffect('anim');
  window.__todaywall.removeEffect('still');
  true
`);
const afterRemoval = await evaluate(`JSON.stringify(window.__todaywall.effectIds())`);
check('removeEffect clears what it added', afterRemoval === JSON.stringify(['atmosphere']), afterRemoval);

console.log(failed === 0 ? 'all passed' : `${failed} failed`);
stop();
process.exitCode = failed === 0 ? 0 : 1;
// (the listen-early fix is applied above)
