// Shader direction regressions, headless Chrome against the dev server.
//
//   npm run dev &
//   node scripts/verify-shaders.mjs
//
// The renderer and the presets must agree that uv (0, 0) is the top-left
// of the picture, so a pattern advanced with - time falls downwards.
// Three static probes check the convention end to end; five motion
// probes measure which way each preset's pattern really goes on screen:
// two screenshots a fraction of a second apart, rows correlated over a
// small vertical shift, and the shift with the best match is the travel.
// Falling presets must travel down; a sign flip shows up as up.
//
// The dev server is used, so the page can import SHADER_PRESETS from
// the source the app ships: the probes check the presets themselves,
// not a copy embedded in this script.
import { launch } from './cdp-lib.mjs';

const PAGE = process.env.DEV_URL ?? 'http://localhost:5173/';
const { send, evaluate, wait, stop } = await launch({ width: 1280, height: 800 });
await send('Page.enable'); await send('Runtime.enable');
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`); if (!ok) failed++; };

// Decode a screenshot into mean brightness per row of a strip of columns.
const rowMeans = async (x0, w, step = 4) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  return evaluate(`(async () => {
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = 'data:image/png;base64,' + ${JSON.stringify(String(data))}; });
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const d = g.getImageData(${x0}, 0, ${w}, img.height).data;
    const rows = [];
    for (let y = 0; y < img.height; y += ${step}) {
      let s = 0;
      for (let x = 0; x < ${w}; x++) { const i = (y * ${w} + x) * 4; s += (d[i] + d[i + 1] + d[i + 2]) / 3; }
      rows.push(s / ${w} / 255);
    }
    return rows;
  })()`);
};

/** Correlate one row series against another shifted by rows; best shift in pixels. */
const bestShift = (a, b, maxShift) => {
  const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  const ma = mean(a), mb = mean(b);
  let best = 0, bestScore = -Infinity;
  for (let d = -maxShift; d <= maxShift; d++) {
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < a.length; i++) {
      const j = i + d;
      const av = a[i] - ma, bv = j >= 0 && j < b.length ? b[j] - mb : 0;
      num += av * bv; da += av * av; db += bv * bv;
    }
    const score = num / Math.sqrt(da * db + 1e-9);
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return { shift: best * 4, score: bestScore }; // rows are 4 px apart
};

const openWall = async (space = 'public') => {
  await send('Page.navigate', { url: PAGE + '?e2e' });
  for (let i = 0; i < 80; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
  await wait(700);
  await evaluate(`(() => { const b = document.querySelector('#welcome .welcome__start'); if (b) b.click(); })(); true`);
  if (space === 'private') { await evaluate(`document.getElementById('hud-private').click(); true`); await wait(500); }
  await wait(200);
};

// ---- 1-3: the static convention, wall and card, and the chain ----
await openWall();
await evaluate(`window.__todaywall.setShaderEffect('probe', 'vec4 effect(vec2 uv, vec4 color, float time) { return vec4(vec3(uv.y), 1.0); }'); true`);
await wait(500);
const rows = await rowMeans(100, 500);
check('the wall shader draws uv.y = 0 at the top', rows[2] < rows[rows.length - 4], `top ${rows[2].toFixed(3)} bottom ${rows[rows.length - 4].toFixed(3)}`);
await evaluate(`window.__todaywall.removeEffect('probe'); true`);

// A card of its own on an empty private wall, so the strip is in the card.
await evaluate(`localStorage.setItem('todaywall.layout.private', JSON.stringify([
  { id: 'p1', kind: 'note', label: 'probe card', cx: -4, cy: 2, wCells: 1, hCells: 1, data: { title: 'p', body: 'x' } },
])); true`);
await openWall('private');
const at = await evaluate(`(() => {
  const r = document.getElementById('wall').getBoundingClientRect();
  return { x: r.left + r.width / 2 + (-4 + 0.5) * 161.8, y: r.top + r.height / 2 + (2 + 0.5) * 100 };
})()`);
const setCardShaders = (code) => evaluate(`(() => {
  const cards = JSON.parse(localStorage.getItem('todaywall.layout.private'));
  cards[0].shaders = ${JSON.stringify(code)};
  localStorage.setItem('todaywall.layout.private', JSON.stringify(cards)); return true;
})()`);
await setCardShaders('vec4 effect(vec2 uv, vec4 color, float time) { return vec4(vec3(uv.y), 1.0); }');
await send('Page.navigate', { url: PAGE + '?e2e' });
for (let i = 0; i < 80; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(700);
await evaluate(`(() => { const b = document.querySelector('#welcome .welcome__start'); if (b) b.click(); })(); true`);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(500);
const crows = await rowMeans(Math.round(at.x) - 40, 80);
const top = crows[Math.round((at.y - 25) / 4)], bottom = crows[Math.round((at.y + 25) / 4)];
check('a card shader draws uv.y = 0 at the card top', top < bottom, `top ${top.toFixed(3)} bottom ${bottom.toFixed(3)}`);

// A chain: the second shader must read the first one's output without a flip.
await setCardShaders([
  'vec4 effect(vec2 uv, vec4 color, float time) { return vec4(vec3(uv.y), 1.0); }',
  'vec4 effect(vec2 uv, vec4 color, float time) { return vec4(vec3(abs(pick(uv).r - uv.y)), 1.0); }',
].join('\n---\n'));
await send('Page.navigate', { url: PAGE + '?e2e' });
for (let i = 0; i < 80; i++) { if (await evaluate(`!!document.getElementById('dock')`)) break; await wait(100); }
await wait(700);
await evaluate(`(() => { const b = document.querySelector('#welcome .welcome__start'); if (b) b.click(); })(); true`);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(500);
const chainRows = await rowMeans(Math.round(at.x) - 40, 80);
const inCard = chainRows.filter((_, i) => Math.abs(i * 4 - at.y) < 45);
const chainMean = inCard.reduce((s, v) => s + v, 0) / inCard.length;
check('a shader chain passes its picture on unflipped', chainMean < 0.08, `|pick(uv).r - uv.y| mean ${chainMean.toFixed(4)}`);

// ---- 4: the presets move downwards ----
// Each preset is watched on the GL plane itself: the page samples its
// own default framebuffer inside the paint event (the buffer is valid
// there), and sample pairs about a quarter of a second apart are
// cross-correlated over vertical shift. A level set of
// fract(f(uv.y) + c·time) moves toward smaller f as time grows — with
// uv.y = 0 at the top that is UP the screen — so a falling preset must
// carry "- time". The watch keeps GL row order (row 0 = the bottom of
// the picture), and reports speed as + down the screen.
await openWall();
const presets = await evaluate(`(async () =>
  (await import('/src/grid/shaders.ts')).SHADER_PRESETS.map((p) => [p.name, p.where, p.code])
)()`);
const byName = Object.fromEntries(presets.map(([n, , c]) => [n, c]));
// scanlines drifts at under a pixel a second naturally, and the rain
// streaks at five to thirteen: both are scaled to a measurable speed,
// which keeps the direction the code encodes (positive factor).
const SCALE = { scanlines: 5, rain: 2 };
// rain on glass has no row texture to correlate: one drop per column,
// nothing repeated vertically, so shift correlation has nothing to
// match and returns noise (measured: +/- 11 px/s at zero travel). Its
// direction is carried by the same "- time" term the four measured
// presets were proven with; the check reviews that term instead.
// The two chips lists the suites expect (see FALLING above and the
// chip checks in verify-edit-window.mjs), in the order they are listed.
const CARD_CHIP_NAMES = ['wave', 'rain on glass', 'snow', 'old paper', 'night light', 'chromatic echo', 'aquarium', 'heat shimmer', 'spotlight', 'pool', 'lantern'];
const WALL_CHIP_NAMES = ['rain', 'aurora', 'snowfall', 'vignette', 'scanlines', 'frosted glass', 'torch', 'ripple', 'dusk'];
// presets whose fall is checked by the "- time" term rather than a
// measured travel (see the note above FALLING)
const FALLING = ['snow', 'rain', 'snowfall', 'scanlines'];
for (const name of FALLING) {
  const scale = SCALE[name] ?? 1;
  const inner = byName[name];
  const code = scale === 1 ? inner : [
    '#define effect effectInner',
    inner,
    '#undef effect',
    `vec4 effect(vec2 uv, vec4 color, float time) {`,
    `  return effectInner(uv, color, time * ${scale});`,
    `}`,
  ].join('\n');
  await evaluate(`
    (() => {
      const canvas = document.getElementById('wall');
      window.__origPaint ??= canvas.onpaint;
      canvas.onpaint = window.__origPaint; // drop a previous watcher first
      window.__todaywall.setShaderEffect('watch', ${JSON.stringify(code)});
      const gl = window.__todaywall.gl.gl;
      const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
      const sw = Math.floor(W / 4), sh = Math.floor(H / 4);
      window.__watch = { samples: [], buf: new Uint8Array(W * H * 4), sw, sh, n: 0 };
      canvas.onpaint = (e) => {
        window.__origPaint(e);
        const s = window.__watch;
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, s.buf);
        // every 4th pixel, both axes; rows stay in GL order
        const small = new Uint8ClampedArray(sw * sh * 4);
        for (let y = 0; y < sh; y++) {
          for (let x = 0; x < sw; x++) {
            const si = (y * sw + x) * 4, bi = ((y * 4) * W + x * 4) * 4;
            small[si] = s.buf[bi]; small[si + 1] = s.buf[bi + 1]; small[si + 2] = s.buf[bi + 2]; small[si + 3] = 255;
          }
        }
        s.samples.push({ t: performance.now(), rows: small });
        if (s.samples.length > 40) s.samples.shift();
        s.n++;
      };
    })(); true`);
  await wait(2200);
  const speeds = await evaluate(`(() => {
    const s = window.__watch;
    const lum = (rows, x, y) => {
      const i = (y * s.sw + x) * 4;
      return (rows[i] + rows[i + 1] + rows[i + 2]) / 765;
    };
    const speeds = [];
    for (let li = 0; li < s.samples.length - 12; li += 4) {
      const a = s.samples[li], b = s.samples[li + 10];
      const dt = (b.t - a.t) / 1000;
      if (dt < 0.15 || dt > 0.4) continue;
      let best = 0, bestNum = -Infinity;
      for (let d = -30; d <= 30; d++) {
        let num = 0, n = 0;
        for (let y = 0; y < s.sh; y++) {
          const j = y - d;
          if (j < 0 || j >= s.sh) continue;
          for (let x = 0; x < s.sw; x++) {
            num += (lum(b.rows, x, y) - lum(a.rows, x, y)) * (lum(a.rows, x, j) - lum(a.rows, x, y));
            n++;
          }
        }
        num /= n || 1;
        if (num > bestNum) { bestNum = num; best = d; }
      }
      // GL rows run bottom-up: a feature moving down the screen lowers
      // its GL row, so the travel d reads negative; report + down.
      speeds.push(-best / dt);
    }
    return speeds;
  })()`, );
  speeds.sort((a, b) => a - b);
  const median = speeds[Math.floor(speeds.length / 2)] ?? 0;
  const q1 = speeds[Math.floor(speeds.length / 4)] ?? 0;
  check(`the ${name} preset travels down the wall`, median > 1 && q1 > 0, `${speeds.map((s) => (s / scale).toFixed(0)).join(' ')} px/s at natural speed`);
}
await evaluate(`
  (() => { document.getElementById('wall').onpaint = window.__origPaint; window.__todaywall.removeEffect('watch'); })(); true`);

// rain on glass: measured noise above (-80..+11 px/s with no pattern to
// follow), so its term is checked by code shape: the drop cycle must
// carry "- time" like the four measured presets.
const rog = byName['rain on glass'].replace(/\s+/g, ' ');
console.log(await evaluate(`true`), '');
check('the rain on glass preset falls by "- time" in its drop cycle',
  /fract\(hash\(cell \+ 3\.0\) - time \* speed \* 0\.12\)/.test(rog), rog.slice(0, 120));

// The chip lists the suites hold must match what the presets carry,
// against the `where` of each preset, not a name guess.
check('the card presets match the chip list the suites expect',
  JSON.stringify(presets.filter(([, w]) => w === 'card').map(([n]) => n)) === JSON.stringify(CARD_CHIP_NAMES),
  JSON.stringify(presets.map(([n]) => n)));
check('the wall presets match the chip list the suites expect',
  JSON.stringify(presets.filter(([, w]) => w === 'wall').map(([n]) => n)) === JSON.stringify(WALL_CHIP_NAMES),
  JSON.stringify(presets.map(([n]) => n)));

await evaluate(`window.__todaywall.removeEffect('preset'); true`);
console.log(failed === 0 ? 'all passed' : `${failed} failed`);
stop();
process.exitCode = failed === 0 ? 0 : 1;
