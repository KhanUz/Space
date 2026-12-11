// The view tab: the same page opened with ?view=<card>, one card only,
// as big as the tab can show.
//
// The URL carries the card itself (kind, label, size, data, html and the
// card's shaders), so the tab needs nothing from the wall that opened
// it: a reload finds the card again, and the address can be shared. The
// card is laid out with the cell ratio it has on the wall — 161.8 by 100
// world units a cell — and scaled to fill the tab. A resize fits again.
//
// A card without shaders is plain DOM over the page. A card with
// shaders keeps the wall's pipeline instead: its shaders are GLSL
// passes over the card's picture, and only the canvas's WebGL context
// (gl.ts) can run them. So the card stays a drawable child of the
// canvas, the browser takes its picture, and the passes draw it onto a
// centred quad of the tab, exactly as the wall draws a card.
import './cards.css';
import './hud.css';
import { cardMarkup, cardClassName } from './templates';
import type { LayoutCard } from './layouts';
import { splitShaders, compileEffect, shaderAnimates } from './shaders';
import { WallGL } from './gl';

// A cell is 161.8 by 100 world units (shared/coords.ts).
const CELL_W = 161.8, CELL_H = 100;

const KINDS = ['news', 'event', 'comment', 'note', 'photo', 'widget'] as const;

/**
 * The card the URL asks for, or null when this is not a view tab. Each
 * field is taken from the address by name.
 */
function cardFromUrl(): (Pick<LayoutCard, 'kind' | 'label' | 'data' | 'html'> & {
  wCells: number; hCells: number; at: { x: number; y: number }; shaders: string;
}) | null {
  const raw = new URLSearchParams(window.location.search).get('view');
  if (!raw) return null;
  try {
    // URLSearchParams has decoded the value once; the JSON is read from
    // it as it is. Decoding again would trip on a % in the HTML.
    const v = JSON.parse(raw);
    if (typeof v?.kind !== 'string' || !KINDS.includes(v.kind)) return null;
    return {
      kind: v.kind, label: String(v.label ?? 'card'),
      wCells: Math.max(1, Math.min(10, Number(v.w) || 1)),
      hCells: Math.max(1, Math.min(5, Number(v.h) || 1)),
      data: v.data ?? {}, html: v.html ?? '',
      shaders: typeof v.shaders === 'string' ? v.shaders : '',
      at: {
        x: Number(String(v.at ?? '0,0').split(',')[0]) || 0,
        y: Number(String(v.at ?? '0,0').split(',')[1]) || 0,
      },
    };
  } catch {
    return null;
  }
}

const card = cardFromUrl();

/**
 * The resolution step of the shaded card's picture, as wall.ts
 * pictureScale does: the card element is laid out this many times its
 * size in cells, so the picture Chrome takes has real pixels when it is
 * scaled up on screen. 2 suits a fullscreen card on a normal screen.
 */
const SNAP = 2;

/** A card program per shader part; one that does not compile is left out. */
function compileCardShaders(gl: WebGL2RenderingContext, code: string): WebGLProgram[] {
  const programs: WebGLProgram[] = [];
  for (const part of splitShaders(code)) {
    const result = compileEffect(gl, part);
    if ('program' in result) programs.push(result.program);
    else console.warn('a card shader was left out:', result.error);
  }
  return programs;
}

if (!card) {
  // No card in the URL: back to the wall.
  window.location.replace(window.location.pathname);
} else {
  document.body.classList.add('is-view');
  const stage = document.getElementById('stage') as HTMLElement;
  const canvas = document.getElementById('wall') as HTMLCanvasElement;
  // Shading asks for the HTML-in-Canvas API; a browser without it shows
  // the same card plain, shaders and all left out (the wall itself needs
  // Chrome 157 anyway, so this only guards odd embeds).
  let shaded = splitShaders(card.shaders).length > 0 &&
    'onpaint' in HTMLCanvasElement.prototype &&
    'texElementSubImage2D' in WebGL2RenderingContext.prototype;
  // Some browsers refuse a WebGL context or have none at all: the card
  // is then shown plain, and the canvas goes the way the plain path
  // expects.
  let gl: WallGL | null = null;
  if (shaded) {
    try {
      gl = new WallGL(canvas);
    } catch {
      shaded = false;
    }
  }
  if (!gl) canvas.remove();
  if (shaded) canvas.setAttribute('layoutsubtree', '');

  const w = card.wCells * CELL_W;
  const h = card.hCells * CELL_H;
  const asCard = { ...card, cx: 0, cy: 0, id: 'view', wCells: card.wCells, hCells: card.hCells } as LayoutCard;

  // A pin at the cell the card was opened from, so a demo can say
  // "this lives at (-2, 1)".
  const pin = document.createElement('div');
  pin.className = 'view-pin';
  pin.textContent = `${card.label} · cell (${card.at.x}, ${card.at.y}) · ${card.wCells}×${card.hCells}`;
  document.body.appendChild(pin);

  const el = document.createElement('div');
  el.className = cardClassName(asCard);
  el.innerHTML = `<div class="card__inner">${cardMarkup(asCard)}</div>`;
  if (gl) {
    // The shaded card is Chrome's drawable: it lives in the canvas and
    // is never placed by the page — the picture taken at SNAP times its
    // cell size is what the shader passes draw. The classes give the
    // card the same clickability a drawn card has on the wall.
    el.setAttribute('drawable', '');
    el.classList.add('is-drawn');
    el.style.width = `${w * SNAP}px`;
    el.style.height = `${h * SNAP}px`;
    el.style.setProperty('--scale', String(SNAP));
    canvas.append(el);
  } else {
    stage.appendChild(el);
  }
  if (gl) stage.classList.add('hic-native');

  // The clock a card of that kind shows is filled here too, as the wall
  // does each minute (wall.ts tickClock).
  const time = el.querySelector('.card__clock-time');
  if (time) {
    const tick = () => {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      time.textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      el.querySelector('.card__clock-date')!.textContent =
        now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    };
    tick();
    window.setInterval(tick, 30_000);
  }

  if (gl) {
    // ---- the shaded path: the wall's pipeline, one fullscreen card ----
    const under = document.createElement('canvas');
    const over = document.createElement('canvas');
    // The quad the card is drawn on, in canvas pixels, from fit().
    let vx = 0, vy = 0, vw = 0, vh = 0;
    let layersChanged = true; // the under/over pictures are empty, uploaded once

    // The card is drawn by WebGL; `place` points Chrome at the quad the
    // card was drawn on, so links and hit-testing reach it.
    const place = () => {
      try {
        canvas.updateElementGeometry(el, {
          canvasTransform: new DOMMatrix().translate(vx, vy).scale(
            vw / (w * SNAP), vh / (h * SNAP),
          ),
        });
      } catch { /* fine without it: the card is still drawn */ }
    };

    const fit = () => {
      // Bitmap 1:1 with CSS pixels (the cards wrap at the wrong width
      // otherwise, the same rule the wall's resize follows).
      const dw = Math.max(1, Math.round(window.innerWidth));
      const dh = Math.max(1, Math.round(window.innerHeight));
      if (canvas.width !== dw || canvas.height !== dh) {
        canvas.width = dw;
        canvas.height = dh;
        under.width = over.width = dw;
        under.height = over.height = dh;
        layersChanged = true;
      }
      // The card keeps its cell ratio and fills the tab as far as it can,
      // centred: the largest scale at which it stays whole.
      const scale = Math.max(0.05, Math.min(dw / w, dh / h));
      vw = Math.round(w * scale);
      vh = Math.round(h * scale);
      vx = Math.round((dw - vw) / 2);
      vy = Math.round((dh - vh) / 2);
      place();
      canvas.requestPaint();
    };
    fit();
    window.addEventListener('resize', fit);

    // The card's picture, taken from its element once Chrome has one.
    const tex = gl.createTexture();
    let stale = true; // a fresh element has no picture in a texture yet
    const uploadCards = (event: CanvasPaintEvent): boolean => {
      if (!stale && !event.changedElements.some((c) => c === el || el.contains(c))) {
        return false;
      }
      try {
        gl.upload(tex, el, w * SNAP, h * SNAP);
        stale = false;
        return true;
      } catch {
        return true; // no picture yet: paint again and try at the next one
      }
    };

    const programs = compileCardShaders(gl.gl, card.shaders);
    const animates = shaderAnimates(card.shaders);
    const started = performance.now();
    let raf = 0;

    // An animated shader needs a paint every frame; a still one is drawn
    // whenever the browser paints (a resize, or the first paintings of
    // the card take the picture), and then costs nothing between.
    const requestPaintSoon = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        canvas.requestPaint();
      });
    };
    if (animates) {
      const loop = () => {
        requestPaintSoon();
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
    // The first paint also asks for itself until the picture is in: the
    // element has no picture in a texture until Chrome has painted it.
    requestPaintSoon();

    // Each frame the browser paints the card children into the canvas's
    // picture, and onpaint takes it and draws the passes over it.
    canvas.onpaint = (event) => {
      const uploaded = uploadCards(event);
      if (!stale) {
        gl.render({
          under, over,
          // The layers are empty and constant: uploaded once, then a
          // frame that only advances the shader skips them.
          underChanged: layersChanged, overChanged: layersChanged,
          fade: 0,
          cards: [{
            tex, texW: Math.ceil(w * SNAP), texH: Math.ceil(h * SNAP),
            x: vx, y: vy, w: vw, h: vh, programs,
          }],
          wall: [], // the card's shaders run per card; none over the tab
          time: (performance.now() - started) / 1000,
        });
        layersChanged = false;
      }
      // A frame whose picture arrived already (uploaded) needs one more
      // paint to show it, as the wall's uploadCards does.
      if (uploaded) requestPaintSoon();
    };
  } else {
    // ---- the plain path: DOM, scaled with zoom so text stays sharp ----
    const fit = () => {
      const vw = window.innerWidth, vh = window.innerHeight;
      const scale = Math.max(0.05, Math.min(vw / w, vh / h));
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.position = 'fixed';
      el.style.left = '50%';
      el.style.top = '50%';
      el.style.transform = 'translate(-50%, -50%)';
      el.style.transformOrigin = 'center';
      el.style.zoom = String(scale);
    };
    fit();
    window.addEventListener('resize', fit);
  }
}
