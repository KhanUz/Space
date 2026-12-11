// Resizing a card from its edges. A thin strip along each edge of a card
// is the grip: dragging it moves that edge only (the top edge grows the
// card upward, the right edge widens it), a corner moves both, and the
// card is drawn again at each size on the way. Everywhere else on the
// card still drags it to another place in the grid.
//
//   PREVIEW_URL=http://localhost:4173/ node scripts/verify-resize.mjs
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
// Four notes: `wide` is the card to resize, `side` and `under` are
// neighbours that stop it, `lone` has room around it.
await evaluate(`(() => {
  const b = document.querySelector('#welcome .welcome__start'); if (b) b.click();
  const note = (id, cx, cy, wCells, hCells, title) =>
    ({ id, kind: 'note', label: 'note', cx, cy, wCells, hCells, data: { title, body: 'pull an edge' } });
  localStorage.setItem('todaywall.layout.private', JSON.stringify([
    note('wide', -3, -2, 2, 1, 'Stretch me'),
    note('side', 1, -2, 1, 1, 'Beside'),
    note('under', -3, 0, 1, 1, 'Below'),
    note('lone', 1, 1, 1, 1, 'On its own'),
  ]));
  return true;
})()`);
await send('Page.navigate', { url: PAGE });
await ready();
await wait(800);
await evaluate(`document.getElementById('hud-private').click(); true`);
await wait(900);
await frames(10);

// The camera looks at the origin, the corner of cell (0, 0), in the
// centre of the window; a cell is 161.8 by 100 world units at zoom 1.
const origin = await evaluate(`(() => {
  const r = document.getElementById('wall').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);
// A point in cell (cx, cy), at fractions fx and fy of the cell.
const pt = (cx, cy, fx = 0.5, fy = 0.5) => ({ x: origin.x + (cx + fx) * 161.8, y: origin.y + (cy + fy) * 100 });
// The card's box on screen, from what the wall stored for it.
const box = (s) => ({ x: origin.x + s.cx * 161.8, y: origin.y + s.cy * 100, w: s.w * 161.8, h: s.h * 100 });

const stored = (id) => evaluate(`(() => {
  const c = JSON.parse(localStorage.getItem('todaywall.layout.private')).find((x) => x.id === ${JSON.stringify(id)});
  return c ? { cx: c.cx, cy: c.cy, w: c.wCells, h: c.hCells } : null;
})()`);
const is = (s, cx, cy, w, h) => !!s && s.cx === cx && s.cy === cy && s.w === w && s.h === h;
const shape = (s) => (s ? `${s.cx},${s.cy} ${s.w} × ${s.h}` : 'gone');

const mouse = (type, x, y, held) => send('Input.dispatchMouseEvent', {
  type, x, y, button: type === 'mouseMoved' && !held ? 'none' : 'left', buttons: held ? 1 : 0, clickCount: 1,
});
// Hovering: a move with no button down.
const hover = async (p) => {
  await mouse('mouseMoved', p.x, p.y, false);
  await wait(60);
  return evaluate(`document.getElementById('stage').style.cursor`);
};
// A drag in eight moves; `mid` runs with the pointer down at `via`.
const drag = async (from, to, via = null, mid = null) => {
  const glide = async (a, b) => {
    for (let i = 1; i <= 8; i++) await mouse('mouseMoved', a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8, true);
  };
  await mouse('mousePressed', from.x, from.y, true);
  if (via) {
    await glide(from, via);
    await wait(300);
    await frames(4);
    if (mid) await mid();
    await glide(via, to);
  } else await glide(from, to);
  await mouse('mouseReleased', to.x, to.y, false);
  await wait(300);
  await frames(4);
};
// Three pixels in from an edge: on the strip, well clear of the middle.
const grips = (b) => ({
  middle: { x: b.x + b.w / 2, y: b.y + b.h / 2 },
  left: { x: b.x + 3, y: b.y + b.h / 2 }, right: { x: b.x + b.w - 3, y: b.y + b.h / 2 },
  top: { x: b.x + b.w / 2, y: b.y + 3 }, bottom: { x: b.x + b.w / 2, y: b.y + b.h - 3 },
  topLeft: { x: b.x + 3, y: b.y + 3 }, topRight: { x: b.x + b.w - 3, y: b.y + 3 },
  bottomLeft: { x: b.x + 3, y: b.y + b.h - 3 }, bottomRight: { x: b.x + b.w - 3, y: b.y + b.h - 3 },
});

// The colour of a small patch of the page, as [r, g, b]: the screenshot
// is drawn into a canvas in the page and read back.
const pixelAt = async (p) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: p.x - 2, y: p.y - 2, width: 4, height: 4, scale: 1 } });
  return evaluate(`(async () => {
    const img = new Image();
    img.src = 'data:image/png;base64,${data}';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 4; c.height = 4;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, 4, 4).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < 16; i++) for (let k = 0; k < 3; k++) sum[k] += d[i * 4 + k];
    return sum.map((v) => v / 16);
  })()`);
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const rgb = (p) => `rgb(${p.map((v) => Math.round(v)).join(', ')})`;

// 1. The cursor says what a press would do: pull on an edge or a corner,
//    drag in the middle.
{
  const g = grips(box(await stored('wide')));
  const seen = {
    middle: await hover(g.middle), left: await hover(g.left), right: await hover(g.right),
    top: await hover(g.top), bottom: await hover(g.bottom),
    topLeft: await hover(g.topLeft), topRight: await hover(g.topRight),
    bottomLeft: await hover(g.bottomLeft), bottomRight: await hover(g.bottomRight),
  };
  const want = {
    middle: 'grab', left: 'ew-resize', right: 'ew-resize', top: 'ns-resize', bottom: 'ns-resize',
    topLeft: 'nwse-resize', topRight: 'nesw-resize', bottomLeft: 'nesw-resize', bottomRight: 'nwse-resize',
  };
  const wrong = Object.keys(want).filter((k) => seen[k] !== want[k]).map((k) => `${k}: ${seen[k]}`);
  check('an edge or corner shows a resize cursor, the middle a grab', wrong.length === 0, wrong.join('; '));
}

// 2. The middle of a card still drags it to another place in the grid,
//    size unchanged — for a 1 × 1 card too.
{
  await drag(pt(1, 1), pt(3, 1));
  const moved = await stored('lone');
  check('a 1 × 1 card drags by its middle', is(moved, 3, 1, 1, 1), shape(moved));
  await drag(pt(3, 1), pt(1, 1));
  const back = await stored('lone');
  check('and back again', is(back, 1, 1, 1, 1), shape(back));

  await drag(pt(-2, -2), pt(-1, -4));
  const wide = await stored('wide');
  check('a wider card drags by its middle and keeps its size', is(wide, -2, -4, 2, 1), shape(wide));
  await drag(pt(-1, -4), pt(-2, -2));
  const home = await stored('wide');
  check('and back again', is(home, -3, -2, 2, 1), shape(home));
}

// 3. The right edge widens, and only widens: the card is drawn again at
//    each size while the pointer is still down.
{
  const g = grips(box(await stored('wide')));
  const fresh = pt(-1, -2, 0.35, 0.5); // wall now, the card once it is 3 wide
  const wall = await pixelAt(fresh);
  const surface = await pixelAt(pt(-3, -2, 0.15, 0.85));
  const still = [await pixelAt(pt(-3, 0, 0.15, 0.85)), await pixelAt(pt(-3, 0, 0.8, 0.3))];
  let mid = null;
  let drawn = null;
  await drag(g.right, pt(0, -2), pt(-1, -2), async () => {
    mid = await stored('wide');
    drawn = await pixelAt(fresh);
  });
  check('while dragged: the right edge makes it 3 × 1, nothing else moves', is(mid, -3, -2, 3, 1), shape(mid));
  check('while dragged: the new cell already shows the card',
    dist(drawn, surface) < 16 && dist(drawn, wall) > 16, `${rgb(wall)} → ${rgb(drawn)}, card ${rgb(surface)}`);
  const end = await stored('wide');
  check('released at two cells further: 4 × 1', is(end, -3, -2, 4, 1), shape(end));
  const after = [await pixelAt(pt(-3, 0, 0.15, 0.85)), await pixelAt(pt(-3, 0, 0.8, 0.3))];
  check('the wall itself does not move under the resize',
    dist(after[0], still[0]) < 3 && dist(after[1], still[1]) < 3, `${still.map(rgb)} → ${after.map(rgb)}`);
}

// 4. A card beside it stops the right edge; dragged back, the card narrows.
{
  let g = grips(box(await stored('wide')));
  await drag(g.right, pt(3, -2));
  const stopped = await stored('wide');
  const side = await stored('side');
  check('the card beside it stops the edge at 4 × 1', is(stopped, -3, -2, 4, 1) && is(side, 1, -2, 1, 1),
    `${shape(stopped)}, beside ${shape(side)}`);
  g = grips(box(stopped));
  await drag(g.right, pt(-1, -2));
  const narrow = await stored('wide');
  check('dragged back, the card narrows to 3 × 1', is(narrow, -3, -2, 3, 1), shape(narrow));
}

// 5. The bottom edge makes it taller, until the card below stops it.
{
  const g = grips(box(await stored('wide')));
  await drag(g.bottom, pt(-2, 0), pt(-2, -1));
  const tall = await stored('wide');
  check('the bottom edge makes it 3 × 2 and stops at the card below', is(tall, -3, -2, 3, 2), shape(tall));
}

// 6. The top edge grows the card upward: its bottom stays where it is.
{
  let g = grips(box(await stored('wide')));
  await drag(g.top, pt(-2, -3));
  const up = await stored('wide');
  check('the top edge grows it upward to 3 × 3', is(up, -3, -3, 3, 3), shape(up));
  g = grips(box(up));
  await drag(g.top, pt(-2, -2));
  const down = await stored('wide');
  check('dragged back down, it is 3 × 2 again', is(down, -3, -2, 3, 2), shape(down));
}

// 7. The left edge grows it leftward: its right side stays where it is.
{
  let g = grips(box(await stored('wide')));
  await drag(g.left, pt(-4, -1));
  const out = await stored('wide');
  check('the left edge grows it leftward to 4 × 2', is(out, -4, -2, 4, 2), shape(out));
  g = grips(box(out));
  await drag(g.left, pt(-3, -1));
  const inn = await stored('wide');
  check('dragged back, it is 3 × 2 again', is(inn, -3, -2, 3, 2), shape(inn));
}

// 8. A corner resizes both ways at once.
{
  let g = grips(box(await stored('wide')));
  await drag(g.topLeft, pt(-4, -3));
  const grown = await stored('wide');
  check('the top-left corner makes it 4 × 3, up and left', is(grown, -4, -3, 4, 3), shape(grown));
  g = grips(box(grown));
  await drag(g.bottomRight, pt(-2, -2));
  const shrunk = await stored('wide');
  check('the bottom-right corner makes it 3 × 2, in and up', is(shrunk, -4, -3, 3, 2), shape(shrunk));
}

// 9. A wall in view mode is a poster: the edges are not grips.
{
  await evaluate(`document.getElementById('dock-settings').click(); true`);
  await wait(200);
  await evaluate(`document.getElementById('settings-mode-view').click(); true`);
  await wait(300);
  const before = await stored('wide');
  const g = grips(box(before));
  const cursor = await hover(g.top);
  await drag(g.top, pt(-3, -4));
  const after = await stored('wide');
  check('view mode: no resize cursor on an edge, and the edge does not resize',
    cursor === 'default' && is(after, -4, -3, 3, 2), `${cursor}, ${shape(after)}`);
  await evaluate(`document.getElementById('dock-settings').click(); true`);
  await wait(200);
  await evaluate(`document.getElementById('settings-mode-edit').click(); true`);
  await wait(300);
}

console.log(failed ? `${failed} failed` : 'all passed');
console.log(logs.length ? logs.slice(0, 5).join('\n') : 'no page errors');
stop();
process.exit(failed ? 1 : 0);
