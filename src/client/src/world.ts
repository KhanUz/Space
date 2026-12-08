import type { Camera } from './camera';
import type { LayoutCard } from './layouts';
import { CELL_W, CELL_H } from '../../shared/coords';

// World geometry: the map plane holds home plates (addresses), not the
// private walls themselves. Zooming into a plate enters that home's
// INTERIOR plane — an unbounded private grid. "Bigger on the inside."
//
// Same cell geometry in both planes (cell = 162x100 world units), so
// entering/exiting at the same zoom value is visually seamless.

export interface HomeRegion {
  userId: string;
  displayName: string;
  /** top-left cell of the plate on the map plane */
  cx: number;
  cy: number;
  /** cells per side (plate is square) */
  size: number;
}

export const HOME_SIZE = 8;
/** Interior preview window shown on the plate (cells). */
export const PREVIEW_CELLS = 6;
/** How much bigger than the viewport the plate must be to enter. */
export const ENTER_OVERSCAN = 1.05;
/** How small the used interior must fit (of min viewport side) to exit. */
export const EXIT_FIT = 0.7;

/** Spiral placement around the origin, no overlap. */
export function spiralHome(k: number): { cx: number; cy: number } {
  if (k === 0) return { cx: -4, cy: -4 };
  const ring = Math.ceil((Math.sqrt(k + 1) - 1) / 1);
  const perRing = 8 * (ring + 1);
  const ringIdx = (k - 1) % perRing;
  const side = Math.floor(ringIdx / (2 * (ring + 1)));
  const t = (ringIdx % (2 * (ring + 1))) - ring;
  const off = (ring + 1) * HOME_SIZE;
  switch (side) {
    case 0: return { cx: t * HOME_SIZE - 4, cy: -off - 4 };
    case 1: return { cx: off - 4, cy: t * HOME_SIZE - 4 };
    case 2: return { cx: t * HOME_SIZE - 4, cy: off - 4 };
    default: return { cx: -off - 4, cy: t * HOME_SIZE - 4 };
  }
}

export function myHome(homes: HomeRegion[]): HomeRegion {
  return homes.find((h) => h.userId === 'me') ?? homes[0];
}

/** Which home plate (if any) contains this map cell? */
export function homeAt(homes: HomeRegion[], cx: number, cy: number): HomeRegion | null {
  for (const h of homes) {
    if (cx >= h.cx && cx < h.cx + h.size && cy >= h.cy && cy < h.cy + h.size) return h;
  }
  return null;
}

/** World-units rect of the plate's interior preview window. */
export function plateInterior(h: HomeRegion) {
  const margin = (h.size - PREVIEW_CELLS) / 2;
  return {
    x: (h.cx + margin) * CELL_W,
    y: (h.cy + margin) * CELL_H,
    w: PREVIEW_CELLS * CELL_W,
    h: PREVIEW_CELLS * CELL_H,
  };
}

export function plateCenter(h: HomeRegion) {
  return {
    x: (h.cx + h.size / 2) * CELL_W,
    y: (h.cy + h.size / 2) * CELL_H,
  };
}

/** Used bounding box of an interior (cells), padded, in world units. */
export function interiorBounds(cards: LayoutCard[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of cards) {
    minX = Math.min(minX, c.cx);
    minY = Math.min(minY, c.cy);
    maxX = Math.max(maxX, c.cx + c.wCells);
    maxY = Math.max(maxY, c.cy + c.hCells);
  }
  if (!Number.isFinite(minX)) return { x: -3 * CELL_W, y: -3 * CELL_H, w: 6 * CELL_W, h: 6 * CELL_H };
  const pad = 1; // one cell of breathing room
  return {
    x: (minX - pad) * CELL_W,
    y: (minY - pad) * CELL_H,
    w: (maxX - minX + pad * 2) * CELL_W,
    h: (maxY - minY + pad * 2) * CELL_H,
  };
}

/** Zoom at which a home's plate fills the viewport (enter threshold). */
export function enterZoom(camera: Camera, h: HomeRegion): number {
  return (camera.vw * ENTER_OVERSCAN) / (h.size * CELL_W);
}

/** Overview zoom for the whole neighborhood. */
export function overviewZoom(homes: HomeRegion[], camera: Camera): number {
  let maxExtent = 0;
  for (const h of homes) {
    maxExtent = Math.max(maxExtent, Math.abs(h.cx + h.size / 2) + Math.abs(h.cy + h.size / 2));
  }
  const extent = Math.max(6, maxExtent + 6);
  return Math.min(1.2, Math.max(0.08, (Math.min(camera.vw, camera.vh) / (extent * 2 * CELL_W)) * 1.6));
}
