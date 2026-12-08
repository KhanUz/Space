// Layouts for the two worlds.
//
// PUBLIC: rect layout set by the server/admin (later). For now the client
//         renders a fixed symmetric rect arrangement — no user editing.
// PRIVATE: user-editable free layout. Cards carry {x, y, wCells, hCells}
//          and the user drags/resizes them. Persisted in localStorage
//          until the backend replaces it (M3).

export interface LayoutCard {
  id: string;
  kind: 'news' | 'event' | 'comment' | 'note' | 'photo' | 'widget';
  label: string;
  /** cell coords + span (golden-ratio cells, see shared/coords.ts) */
  cx: number;
  cy: number;
  wCells: number;
  hCells: number;
}

// ---- Public layout (admin-defined, hardcoded rect for now) ----

export function publicLayout(): LayoutCard[] {
  // A tidy row of news slots + two event slots, mirrored around origin.
  // Positions are in cells; 1 cell = 162x100 world units.
  const out: LayoutCard[] = [];
  const kinds: LayoutCard['kind'][] = ['news', 'news', 'event', 'news', 'comment'];
  for (let i = 0; i < kinds.length; i++) {
    out.push({
      id: `pub-${i}`,
      kind: kinds[i],
      label: kinds[i],
      cx: -2 + i,
      cy: 0,
      wCells: 1,
      hCells: 1,
    });
  }
  return out;
}

// ---- Private layout (user-editable) ----

const PRIV_KEY = 'todaywall.layout.private';

export function defaultPrivateLayout(): LayoutCard[] {
  return [
    { id: 'p-weather', kind: 'widget', label: 'weather', cx: -1, cy: -1, wCells: 1, hCells: 1 },
    { id: 'p-note',    kind: 'note',    label: 'note',    cx:  0, cy: -1, wCells: 2, hCells: 1 },
    { id: 'p-todo',    kind: 'widget', label: 'todo',    cx: -1, cy:  0, wCells: 1, hCells: 2 },
    { id: 'p-mark',    kind: 'widget', label: 'marks',   cx:  0, cy:  0, wCells: 1, hCells: 1 },
    { id: 'p-photo',   kind: 'photo',  label: 'photo',   cx:  1, cy:  0, wCells: 1, hCells: 1 },
  ];
}

export function loadPrivateLayout(): LayoutCard[] {
  try {
    const raw = localStorage.getItem(PRIV_KEY);
    if (!raw) return defaultPrivateLayout();
    const parsed = JSON.parse(raw) as LayoutCard[];
    if (!Array.isArray(parsed) || parsed.length === 0) return defaultPrivateLayout();
    return parsed;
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
  const w = Math.max(1, Math.min(4, wCells));
  const h = Math.max(1, Math.min(3, hCells));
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
