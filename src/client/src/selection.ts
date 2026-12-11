import { codeLabel, type LayoutCard } from './layouts';

// A selection is a rectangle of cells on the private wall. The user picks
// it with the middle button: a press takes the card under the pointer
// whole, or the one cell there if it is empty, and a drag grows that to
// the cell under the pointer. The HTML they write goes into it as one
// card of that size. A selection has no size limit.

export interface CellRect {
  /** Cell of the top-left corner. */
  x: number;
  y: number;
  /** Size in cells, at least 1. */
  w: number;
  h: number;
}

/** A cell, as a one-cell rectangle. */
export function singleCell(x: number, y: number): CellRect {
  return { x, y, w: 1, h: 1 };
}

/** The smallest rectangle that holds both rectangles. */
export function rectHull(a: CellRect, b: CellRect): CellRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

/**
 * The same rectangle with another size, keeping its top-left corner.
 * A size is at least one cell, and one that is not a finite number
 * (an emptied field, a pasted "1e999") is one cell.
 */
export function resizeRect(rect: CellRect, w: number, h: number): CellRect {
  const side = (n: number) => (Number.isFinite(n) ? Math.max(1, Math.round(n)) : 1);
  return { x: rect.x, y: rect.y, w: side(w), h: side(h) };
}

/** "3 × 2", the size of a rectangle in cells. */
export function rectLabel(rect: CellRect): string {
  return `${rect.w} × ${rect.h}`;
}

/** Whether a card covers any cell of a rectangle. */
export function touchesCard(rect: CellRect, card: LayoutCard): boolean {
  return (
    rect.x < card.cx + card.wCells && rect.x + rect.w > card.cx &&
    rect.y < card.cy + card.hCells && rect.y + rect.h > card.cy
  );
}

let nextHtmlId = 0;

/**
 * Put code the user wrote into a rectangle of a private layout, as one
 * card of that size. A selection that lies inside a single card only
 * replaces what that card shows, which keeps its size. Otherwise the
 * new card takes the rectangle, and every card that covers any of its
 * cells is merged into it, that is, removed.
 * `html` must already be limited to the allowlist (see sanitize.ts).
 */
export function placeHtml(cards: LayoutCard[], rect: CellRect, html: string): LayoutCard[] {
  const touched = cards.filter((c) => touchesCard(rect, c));
  const only = touched.length === 1 ? touched[0] : null;
  const inside = only !== null &&
    rect.x >= only.cx && rect.y >= only.cy &&
    rect.x + rect.w <= only.cx + only.wCells && rect.y + rect.h <= only.cy + only.hCells;
  if (only && inside) {
    return cards.map((c) => (c === only ? { ...c, html } : c));
  }
  const kept = cards.filter((c) => !touchesCard(rect, c));
  return [
    ...kept,
    {
      id: `p-html-${Date.now().toString(36)}-${nextHtmlId++}`,
      kind: 'note', label: codeLabel(html) || 'card', cx: rect.x, cy: rect.y, wCells: rect.w, hCells: rect.h,
      html,
    },
  ];
}
