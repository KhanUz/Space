import type { Vec2 } from './camera';
import { CELL_W, CELL_H } from '../../../shared/coords';

// Spatial grid: maps cell coords -> world-space chunks of entities.
// Enables O(visible) rendering and O(1) cell hit queries.

export interface Entity {
  id: string;
  cx: number; // cell x
  cy: number; // cell y
}

/** Axis-aligned world rect for a cell. */
export function cellRect(cx: number, cy: number): { x: number; y: number; w: number; h: number } {
  return { x: cx * CELL_W, y: cy * CELL_H, w: CELL_W, h: CELL_H };
}

export function cellAt(wx: number, wy: number): Vec2 {
  return { x: Math.floor(wx / CELL_W), y: Math.floor(wy / CELL_H) };
}

export class SpatialIndex<T extends Entity> {
  private cells = new Map<string, T[]>();

  private key(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  insert(e: T): void {
    const k = this.key(e.cx, e.cy);
    const bucket = this.cells.get(k);
    if (bucket) bucket.push(e);
    else this.cells.set(k, [e]);
  }

  remove(e: T): void {
    const k = this.key(e.cx, e.cy);
    const bucket = this.cells.get(k);
    if (!bucket) return;
    const i = bucket.indexOf(e);
    if (i >= 0) bucket.splice(i, 1);
    if (bucket.length === 0) this.cells.delete(k);
  }

  /** All entities in one cell. */
  inCell(cx: number, cy: number): T[] {
    return this.cells.get(this.key(cx, cy)) ?? [];
  }

  /** Every entity in the index (linear in entity count). */
  all(): T[] {
    const out: T[] = [];
    for (const bucket of this.cells.values()) out.push(...bucket);
    return out;
  }

  /**
   * Entities in any cell overlapping the world rect.
   * An entity matches when its anchor cell (cx, cy) lies in the rect —
   * the same rule on both paths below.
   *
   * Guarded: the dense scan is linear in cell count, so a rect covering
   * more cells than a sane cap falls back to a linear filter over all()
   * instead of looping over (potentially billions of) empty cells.
   */
  queryRect(x: number, y: number, w: number, h: number): T[] {
    const c0 = cellAt(x, y);
    const c1 = cellAt(x + w, y + h);
    const cols = c1.x - c0.x + 1;
    const rows = c1.y - c0.y + 1;
    if (cols * rows > MAX_DENSE_CELLS) {
      return this.all().filter((e) =>
        e.cx >= c0.x && e.cx <= c1.x && e.cy >= c0.y && e.cy <= c1.y,
      );
    }
    const out: T[] = [];
    for (let cx = c0.x; cx <= c1.x; cx++)
      for (let cy = c0.y; cy <= c1.y; cy++) {
        const b = this.cells.get(this.key(cx, cy));
        if (b) out.push(...b);
      }
    return out;
  }
}

/** Dense cell scans above this fall back to a linear filter (see queryRect). */
const MAX_DENSE_CELLS = 40_000;

/** Visible cell range for a viewport in world coords (inclusive). */
export function visibleCells(
  x: number, y: number, w: number, h: number,
): { cx0: number; cy0: number; cx1: number; cy1: number } {
  const c0 = cellAt(x, y);
  const c1 = cellAt(x + w, y + h);
  return { cx0: c0.x, cy0: c0.y, cx1: c1.x, cy1: c1.y };
}
