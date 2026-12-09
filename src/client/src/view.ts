// The view tab: the same page opened with ?view=<card>, one card only,
// as big as the tab can show.
//
// The URL carries the card itself (kind, label, size, data, html), so
// the tab needs nothing from the wall that opened it: a reload finds
// the card again, and the address can be shared. The card is laid out
// with the cell ratio it has on the wall — 161.8 by 100 world units a
// cell — and scaled with zoom (not transform scale), so its text stays
// as sharp as it is on the wall. The first fit is the tighter of width
// and height; the card is centred. A resize fits it again.
import './cards.css';
import './hud.css';
import { cardMarkup, cardClassName } from './templates';
import type { LayoutCard } from './layouts';

// A cell is 161.8 by 100 world units (shared/coords.ts).
const CELL_W = 161.8, CELL_H = 100;

const KINDS = ['news', 'event', 'comment', 'note', 'photo', 'widget'] as const;

/** The card the URL asks for, or null when this is not a view tab. */
function cardFromUrl(): (Pick<LayoutCard, 'kind' | 'label' | 'data' | 'html'> & {
  wCells: number; hCells: number; at: { x: number; y: number };
}) | null {
  const raw = new URLSearchParams(window.location.search).get('view');
  if (!raw) return null;
  try {
    const v = JSON.parse(decodeURIComponent(raw));
    if (typeof v?.kind !== 'string' || !KINDS.includes(v.kind)) return null;
    return {
      kind: v.kind, label: String(v.label ?? 'card'),
      wCells: Math.max(1, Math.min(10, Number(v.w) || 1)),
      hCells: Math.max(1, Math.min(5, Number(v.h) || 1)),
      data: v.data ?? {}, html: v.html ?? '',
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
if (!card) {
  // No card in the URL: back to the wall.
  window.location.replace(window.location.pathname);
} else {
  document.body.classList.add('is-view');
  const stage = document.getElementById('stage') as HTMLElement;
  const canvas = document.getElementById('wall') as HTMLCanvasElement;
  // The card does not need the canvas behind it; it is taken out, which
  // also keeps the wall's WebGL from starting in this tab.
  canvas.remove();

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
  stage.appendChild(el);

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

  // Fit: the card keeps its cell ratio and fills the tab as far as it
  // can: the scale fits the wider side first (width or height, the one
  // that is the tighter), and the other side is then what the ratio
  // gives — the largest scale at which the whole card stays visible.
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
