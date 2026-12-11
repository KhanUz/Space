import type { CardData } from '../cards/render';
import { SHADER_PRESETS } from './shaders';
import type { CardRecord } from '../../../shared/cards.ts';

// Layouts for the two walls.
//
// PUBLIC: rect layout set by the server/admin (later). For now the client
//         renders a fixed symmetric rect arrangement — no user editing.
// PRIVATE: user-editable free layout. Cards carry {cx, cy, wCells, hCells}
//          and the user drags/resizes them. Persisted in localStorage
//          until the backend replaces it (M3).

export interface LayoutCard {
  id: string;
  kind: 'news' | 'event' | 'comment' | 'note' | 'photo' | 'widget';
  /** The card's name, and the title when the card has no data. */
  label: string;
  /** cell coords + span (golden-ratio cells, see shared/coords.ts) */
  cx: number;
  cy: number;
  wCells: number;
  hCells: number;
  /** Text for the template of the card's kind, by slot name. */
  data?: CardData;
  /**
   * HTML the user wrote for their own wall. It is limited to the allowlist
   * in sanitize.ts when it is saved and again before it is rendered.
   */
  html?: string;
  /**
   * CSS the user wrote for the card's HTML, kept beside it rather than
   * in a style block inside it. Sanitize.ts scopes every selector to
   * this one card before the markup is rendered.
   */
  css?: string;
  /**
   * Shaders the user wrote for this card on their own wall: one or more
   * GLSL functions, separated by a line of "---" (see shaders.ts).
   */
  shaders?: string;
  /** True when the card came from the server and must not be saved locally. */
  remote?: boolean;
}

/**
 * Give a card the code written for it. `html` is already limited to the
 * allowlist (see sanitize.ts): with some, the card shows it in place of
 * its kind's look, and is called HTML, as a card put from the dock
 * is; with none, a card keeps its kind's look. The shaders replace
 * the card's, and come off when there are none.
 */
export function setCardCode(cards: LayoutCard[], id: string, html: string, css: string, shaders: string): LayoutCard[] {
  return cards.map((c) => {
    if (c.id !== id) return c;
    return {
      ...c,
      html: html || undefined,
      css: css || undefined,
      label: codeLabel(html) || c.label,
      shaders: shaders || undefined,
    };
  });
}

/** What a card that shows code of the user's own is called, by what it shows. */
export function codeLabel(html: string): string {
  return html ? 'HTML' : '';
}

// ---- Public layout (admin-defined, hardcoded rect for now) ----

export function publicLayout(): LayoutCard[] {
  // A row of news slots with an event and a comment, mirrored around the
  // origin. Positions are in cells; 1 cell = 162x100 world units.
  const cards: Array<Pick<LayoutCard, 'kind' | 'label' | 'data'>> = [
    {
      kind: 'news', label: 'library',
      data: {
        source: 'Bingyan', time: '2h',
        title: 'Library stays open round the clock from Dec 15',
        body: 'Reading rooms 1 to 3 keep open through the exam weeks. Bring your campus card.',
      },
    },
    {
      kind: 'news', label: 'shuttle',
      data: {
        source: 'Logistics', time: '5h',
        title: 'Late shuttle line added between the two campuses',
        body: 'Leaves every 20 minutes from 21:00 to midnight, seven days a week.',
      },
    },
    {
      kind: 'event', label: 'concert',
      data: {
        time: 'Fri 19:00', title: 'Winter concert', place: 'Main hall',
        body: 'Six campus bands, one night. Free entry, seats on a first-come basis.',
      },
    },
    {
      kind: 'news', label: 'hackathon',
      data: {
        source: 'Bingyan', time: '1d',
        title: 'Hackathon submissions open on Dec 11',
        body: 'The form closes on Dec 12 at 24:00. Bring your demo to the booth on Dec 13.',
      },
    },
    {
      kind: 'comment', label: 'question',
      data: { author: 'a student', expires: 'expires in 2h', body: 'Is anyone going to the concert on Friday?' },
    },
  ];
  return cards.map((card, i) => ({ id: `pub-${i}`, cx: -2 + i, cy: 0, wCells: 1, hCells: 1, ...card }));
}

// ---- Private layout (user-editable) ----

const PRIV_KEY = 'todaywall.layout.private';

export function defaultPrivateLayout(): LayoutCard[] {
  // A block of cards centred on the origin (the corner of cells 0,0),
  // so entering my wall always reads the same: the clock and the class
  // by the origin, the weather and the todo to their left, the goals,
  // countdown and photo to the right and below.
  return [
    {
      id: 'p-weather', kind: 'widget', label: 'weather', cx: -2, cy: -1, wCells: 1, hCells: 1,
      data: { theme: 'sunny', title: 'Weather', value: '22°', lines: 'Clear\nWind 2 m/s' },
      shaders: SHADER_PRESETS.find((p) => p.name === 'wave')?.code,
    },
    {
      id: 'p-note', kind: 'note', label: 'note', cx: -1, cy: -1, wCells: 2, hCells: 1,
      data: { title: 'Today', body: 'Ship the demo\nCall home' },
    },
    {
      id: 'p-todo', kind: 'widget', label: 'todo', cx: -2, cy: 0, wCells: 1, hCells: 2,
      data: { title: 'Todo', lines: 'Wire HTML cards\nRecord a demo video\nSleep' },
    },
    {
      id: 'p-clock', kind: 'widget', label: 'clock', cx: -1, cy: 0, wCells: 1, hCells: 1,
      data: { look: 'clock' },
    },
    {
      id: 'p-class', kind: 'widget', label: 'next class', cx: 0, cy: 0, wCells: 1, hCells: 1,
      data: {
        look: 'classes', title: 'Next class', now: '14:00',
        lines: '10:00|Linear algebra|B204\n14:00|Databases|A118\n16:00|Studio|C301',
      },
    },
    {
      id: 'p-count', kind: 'widget', label: 'countdown', cx: -1, cy: 1, wCells: 1, hCells: 1,
      data: { look: 'countdown', title: 'Exams', value: '12', total: '30' },
    },
    {
      id: 'p-progress', kind: 'widget', label: 'goals', cx: 0, cy: 1, wCells: 1, hCells: 1,
      data: { look: 'progress', title: 'Goals', lines: 'problems: 12/20\nchapters: 3/8' },
    },
    {
      id: 'p-photo', kind: 'photo', label: 'photo', cx: 1, cy: 0, wCells: 1, hCells: 2,
      data: { theme: 'night', caption: "Last week's sunset" },
      shaders: SHADER_PRESETS.find((p) => p.name === 'snow')?.code,
    },
  ];
}

export function loadPrivateLayout(): LayoutCard[] {
  try {
    const raw = localStorage.getItem(PRIV_KEY);
    if (!raw) return defaultPrivateLayout();
    const parsed = JSON.parse(raw) as LayoutCard[];
    if (!Array.isArray(parsed) || parsed.length === 0) return defaultPrivateLayout();
    // A layout saved before cards had content keeps its cards, with the demo text.
    const demo = new Map(defaultPrivateLayout().map((c) => [c.id, c.data]));
    return parsed.map((c) => (c.data || !demo.has(c.id) ? c : { ...c, data: demo.get(c.id) }));
  } catch {
    return defaultPrivateLayout();
  }
}

export function savePrivateLayout(cards: LayoutCard[]): void {
  try {
    localStorage.setItem(PRIV_KEY, JSON.stringify(cards));
  } catch {
    /* non-fatal */
  }
}

/**
 * The first place where a card of this size lies on nothing, scanning
 * right from the origin and then down, as the cards added from the
 * palette are placed. Null when the eight rows scanned have no room.
 */
export function freeSpot(cards: LayoutCard[], w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  const taken = (x: number, y: number) =>
    cards.some((c) => x >= c.cx && x < c.cx + c.wCells && y >= c.cy && y < c.cy + c.hCells);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let fits = true;
      for (let dy = 0; dy < h && fits; dy++) {
        for (let dx = 0; dx < w && fits; dx++) {
          if (taken(x + dx, y + dy)) fits = false;
        }
      }
      if (fits) return { x, y, w, h };
    }
  }
  return null;
}

/** Servant of the drag editor: move a card in cell units, no overlap. */
export function moveCard(cards: LayoutCard[], id: string, cx: number, cy: number): LayoutCard[] {
  const card = cards.find((c) => c.id === id);
  if (!card) return cards;
  const others = cards.filter((c) => c.id !== id);
  const hits = (a: LayoutCard) =>
    cx < a.cx + a.wCells && cx + card.wCells > a.cx &&
    cy < a.cy + a.hCells && cy + card.hCells > a.cy;
  if (others.some(hits)) return cards; // reject overlapping moves
  return cards.map((c) => (c.id === id ? { ...c, cx, cy } : c));
}

/** Grow or shrink a card by whole cells, keeping its top-left cell (a double-click). */
export function resizeCard(
  cards: LayoutCard[], id: string, wCells: number, hCells: number,
): LayoutCard[] {
  const card = cards.find((c) => c.id === id);
  if (!card) return cards;
  const w = Math.max(1, wCells);
  const h = Math.max(1, hCells);
  const others = cards.filter((c) => c.id !== id);
  const hits = (a: LayoutCard) =>
    card.cx < a.cx + a.wCells && card.cx + w > a.cx &&
    card.cy < a.cy + a.hCells && card.cy + h > a.cy;
  if (others.some(hits)) return cards;
  return cards.map((c) => (c.id === id ? { ...c, wCells: w, hCells: h } : c));
}

/** The edges of a card that a drag moves; the others stay where they are. */
export type CardEdges = { left: boolean; right: boolean; top: boolean; bottom: boolean };

/**
 * Resize a card by dragging some of its edges to the cell under the
 * pointer, in whole cells. A dragged edge follows the pointer and the
 * others stay put, so the top edge grows a card upward from its bottom,
 * and a corner grows it both ways. An edge never crosses the one
 * opposite it (a card is at least 1 × 1); otherwise a card may be any
 * size. A size that would land on another card is not taken; a corner
 * drag then takes whichever direction is free.
 */
export function stretchCard(
  cards: LayoutCard[], id: string, edges: CardEdges, to: { x: number; y: number },
): LayoutCard[] {
  const card = cards.find((c) => c.id === id);
  if (!card) return cards;
  // The cell edges of the card before the drag.
  const right = card.cx + card.wCells - 1;
  const bottom = card.cy + card.hCells - 1;
  const x1 = edges.left ? Math.min(to.x, right) : card.cx;
  const x2 = edges.right ? Math.max(to.x, card.cx) : right;
  const y1 = edges.top ? Math.min(to.y, bottom) : card.cy;
  const y2 = edges.bottom ? Math.max(to.y, card.cy) : bottom;
  const others = cards.filter((c) => c.id !== id);
  const free = (x: number, y: number, w: number, h: number) =>
    !others.some((a) =>
      x < a.cx + a.wCells && x + w > a.cx && y < a.cy + a.hCells && y + h > a.cy,
    );
  // Both directions where they fit, then each on its own.
  const tries: Array<[number, number, number, number]> = [
    [x1, y1, x2 - x1 + 1, y2 - y1 + 1],
    [x1, card.cy, x2 - x1 + 1, card.hCells],
    [card.cx, y1, card.wCells, y2 - y1 + 1],
  ];
  const fit = tries.find(([x, y, w, h]) => free(x, y, w, h));
  if (!fit) return cards;
  const [cx, cy, wCells, hCells] = fit;
  if (cx === card.cx && cy === card.cy && wCells === card.wCells && hCells === card.hCells) {
    return cards; // the pointer is still in the cell it started in
  }
  return cards.map((c) => (c.id === id ? { ...c, cx, cy, wCells, hCells } : c));
}

/** Free-world-space placement for private cards (world units). */
export function cardWorldRect(card: LayoutCard, CELL_W: number, CELL_H: number) {
  return {
    x: card.cx * CELL_W,
    y: card.cy * CELL_H,
    w: card.wCells * CELL_W,
    h: card.hCells * CELL_H,
  };
}

/** A card from the server becomes a wall card. Slot names match the
 * templates so both render the same. */
export function cardRecordToLayout(card: CardRecord): LayoutCard {
  const data: Record<string, string> = { ...card.payload };
  return {
    id: card.id,
    kind: card.kind,
    label: (data.title ?? card.kind).slice(0, 24),
    cx: card.cx,
    cy: card.cy,
    wCells: card.wCells,
    hCells: card.hCells,
    data,
    html: card.html,
    remote: true,
  };
}
