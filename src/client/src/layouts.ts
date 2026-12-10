import type { CardData } from './templates';
import { SHADER_PRESETS } from './shaders';
import { MAX_CARD_W, MAX_CARD_H } from '../../shared/coords';
import type { CardRecord } from '../../shared/cards.ts';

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
   * Shaders the user wrote for this card on their own wall: one or more
   * GLSL functions, separated by a line of "---" (see shaders.ts).
   */
  shaders?: string;
  /** True when the card came from the server and must not be saved locally. */
  remote?: boolean;
}

/**
 * The card kinds a user can add from the palette, with the data a new card
 * of that kind starts with. The palette builds a wall live at the demo.
 */
export const CARD_PALETTE: Array<{
  kind: LayoutCard['kind'];
  name: string;
  hint: string;
  data: CardData;
}> = [
  { kind: 'note', name: 'note', hint: 'a short text', data: { title: 'Note', body: 'Write here' } },
  { kind: 'news', name: 'news', hint: 'a story with a source', data: { source: 'Bingyan', title: 'News', body: 'What happened' } },
  { kind: 'event', name: 'event', hint: 'a time and a place', data: { time: 'Fri 19:00', title: 'Event', place: 'Main hall' } },
  { kind: 'comment', name: 'comment', hint: 'expires on its own', data: { author: 'you', expires: 'expires in 2h', body: 'Say something' } },
  { kind: 'widget', name: 'number', hint: 'a big value and a list', data: { title: 'Widget', value: '0', lines: 'one\ntwo' } },
  { kind: 'widget', name: 'countdown', hint: 'days left until a date', data: { look: 'countdown', title: 'Countdown', value: '0', total: '30' } },
  { kind: 'widget', name: 'progress', hint: 'a bar per goal', data: { look: 'progress', title: 'Goals', lines: 'problems: 12/20\nchapters: 3/8' } },
  { kind: 'widget', name: 'clock', hint: 'the time and the date', data: { look: 'clock' } },
  { kind: 'photo', name: 'photo', hint: 'a picture and a caption', data: { theme: 'night', caption: 'A photo' } },
];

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

/** Grow/shrink a card by whole cells (drag corner). */
export function resizeCard(
  cards: LayoutCard[], id: string, wCells: number, hCells: number,
): LayoutCard[] {
  const card = cards.find((c) => c.id === id);
  if (!card) return cards;
  const w = Math.max(1, Math.min(MAX_CARD_W, wCells));
  const h = Math.max(1, Math.min(MAX_CARD_H, hCells));
  const others = cards.filter((c) => c.id !== id);
  const hits = (a: LayoutCard) =>
    card.cx < a.cx + a.wCells && card.cx + w > a.cx &&
    card.cy < a.cy + a.hCells && card.cy + h > a.cy;
  if (others.some(hits)) return cards;
  return cards.map((c) => (c.id === id ? { ...c, wCells: w, hCells: h } : c));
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
