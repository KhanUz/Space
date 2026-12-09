import type { LayoutCard } from './layouts';
import { MAX_CARD_W, MAX_CARD_H } from '../../shared/coords';

// A selection is a rectangle of cells on the private wall. The user drags
// it out with the selection tool (or clicks one cell), and the HTML they
// write goes into it as one card of that size.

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

/** The rectangle between two cells, each counted whole. */
function between(anchor: number, pointer: number, max: number): { start: number; span: number } {
  if (pointer >= anchor) {
    return { start: anchor, span: Math.min(max, pointer - anchor + 1) };
  }
  // Dragged towards smaller coordinates: keep the end under the pointer.
  const start = Math.max(anchor - max + 1, pointer);
  return { start, span: anchor - start + 1 };
}

/** The rectangle dragged from the cell `anchor` to the cell `pointer`, cut to the largest card. */
export function rectBetween(anchor: { x: number; y: number }, pointer: { x: number; y: number }): CellRect {
  const cx = between(anchor.x, pointer.x, MAX_CARD_W);
  const cy = between(anchor.y, pointer.y, MAX_CARD_H);
  return { x: cx.start, y: cy.start, w: cx.span, h: cy.span };
}

/** The same rectangle with another size, keeping its top-left corner and staying inside the limits. */
export function resizeRect(rect: CellRect, w: number, h: number): CellRect {
  return {
    x: rect.x,
    y: rect.y,
    w: Math.max(1, Math.min(MAX_CARD_W, Math.round(w) || 1)),
    h: Math.max(1, Math.min(MAX_CARD_H, Math.round(h) || 1)),
  };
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
 * Put HTML the user wrote into a rectangle of a private layout, as one
 * card of that size. A selection that lies inside a single card only
 * replaces the HTML of that card, which keeps its size. Otherwise the new
 * card takes the rectangle, and every card that covers any of its cells
 * is merged into it, that is, removed.
 * `html` must already be limited to the allowlist (see sanitize.ts).
 */
export function placeHtml(cards: LayoutCard[], rect: CellRect, html: string): LayoutCard[] {
  const touched = cards.filter((c) => touchesCard(rect, c));
  const only = touched.length === 1 ? touched[0] : null;
  const inside = only !== null &&
    rect.x >= only.cx && rect.y >= only.cy &&
    rect.x + rect.w <= only.cx + only.wCells && rect.y + rect.h <= only.cy + only.hCells;
  if (only && inside) return cards.map((c) => (c === only ? { ...c, html } : c));
  const kept = cards.filter((c) => !touchesCard(rect, c));
  return [
    ...kept,
    {
      id: `p-html-${Date.now().toString(36)}-${nextHtmlId++}`,
      kind: 'note', label: 'HTML', cx: rect.x, cy: rect.y, wCells: rect.w, hCells: rect.h, html,
    },
  ];
}
