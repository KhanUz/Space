import type { Camera } from './camera';
import type { LayoutCard } from './layouts';
import { CELL_W, CELL_H } from '../../shared/coords';

// One continuous world — space is LOCATION, not a mode.
//
// The public grid covers the whole plane; home grids are reserved
// regions inside it. Private and public cards coexist on one canvas:
// "zoomed out = public, zoomed in = private" emerges from geography.
// No threshold, no switch gesture, no mode. Navigation is the switch.
//
// Geometry (in CELL units, cell = 162x100 world units):
//   - homes: 8x8 cells, placed on a spiral around the origin
//   - home margin: cards never occupy the outer 1-cell ring of a home,
//     so the porch edge is visible from the public side
//   - privacy: server-side; the world layout here only decides placement

export interface HomeRegion {
  userId: string;
  displayName: string;
  /** top-left cell of the 8x8 home region */
  cx: number;
  cy: number;
  size: number; // cells per side (8)
}

export const HOME_SIZE = 8;

/** Which home (if any) owns this cell? Public cells live everywhere else. */
export function homeAt(homes: HomeRegion[], cx: number, cy: number): HomeRegion | null {
  for (const h of homes) {
    if (cx >= h.cx && cx < h.cx + h.size && cy >= h.cy && cy < h.cy + h.size) return h;
  }
  return null;
}

/** Spiral placement: k=0 center, then rings outward, no overlap. */
export function spiralHome(k: number): { cx: number; cy: number } {
  if (k === 0) return { cx: -4, cy: -4 };
  const ring = Math.ceil((Math.sqrt(k + 1) - 1) / 1); // ring index
  const perRing = 8 * (ring + 1); // homes per ring (8 sides × (ring+1))
  const idx = k - 1;
  const ringIdx = idx % perRing;
  const side = Math.floor(ringIdx / (2 * (ring + 1))); // 0..3
  const t = (ringIdx % (2 * (ring + 1))) - ring; // -ring..ring
  const off = (ring + 1) * HOME_SIZE; // world offset in cells
  switch (side) {
    case 0: return { cx: t * HOME_SIZE - 4, cy: -off - 4 };
    case 1: return { cx: off - 4, cy: t * HOME_SIZE - 4 };
    case 2: return { cx: t * HOME_SIZE - 4, cy: off - 4 };
    default: return { cx: -off - 4, cy: t * HOME_SIZE - 4 };
  }
}

/** World rect of a home's interior (inside the 1-cell porch margin). */
export function homeInterior(h: HomeRegion) {
  return {
    x: (h.cx + 1) * CELL_W,
    y: (h.cy + 1) * CELL_H,
    w: (h.size - 2) * CELL_W,
    h: (h.size - 2) * CELL_H,
  };
}

/** Clamp a card rect into the interior of its home (placement guard). */
export function clampToInterior(
  card: { cx: number; cy: number; wCells: number; hCells: number },
  home: HomeRegion,
): { cx: number; cy: number } {
  const minX = home.cx + 1;
  const minY = home.cy + 1;
  const maxX = home.cx + home.size - 1 - card.wCells;
  const maxY = home.cy + home.size - 1 - card.hCells;
  return {
    cx: Math.min(Math.max(card.cx, minX), Math.max(minX, maxX)),
    cy: Math.min(Math.max(card.cy, minY), Math.max(minY, maxY)),
  };
}

/**
 * Camera helper: fly to a home so its interior fills the viewport
 * (the "zoom into my wall" gesture).
 */
export function homeViewZoom(camera: Camera, h: HomeRegion): number {
  const interior = homeInterior(h);
  const fitW = camera.vw / (interior.w + CELL_W * 0.5);
  const fitH = camera.vh / (interior.h + CELL_H * 0.5);
  return Math.min(ZOOM_SOFT_MAX, Math.max(0.5, Math.min(fitW, fitH)));
}

const ZOOM_SOFT_MAX = 3.2;

/** Overview zoom for the whole neighborhood (homes visible as markers). */
export function overviewZoom(homes: HomeRegion[], camera: Camera): number {
  let maxExtent = 0;
  for (const h of homes) {
    maxExtent = Math.max(
      maxExtent,
      Math.abs((h.cx + h.size / 2)) + Math.abs((h.cy + h.size / 2)),
    );
  }
  const extent = Math.max(6, maxExtent + 6); // cells from origin, padded
  return Math.min(
    1.2,
    Math.max(0.08, Math.min(camera.vw, camera.vh) / (extent * 2 * CELL_W) * 1.6),
  );
}

/** Is the camera "at" this home (interior mostly fills the screen)? */
export function isInsideHome(cam: Camera, h: HomeRegion): boolean {
  const c = cam.screenToWorld(cam.vw / 2, cam.vh / 2);
  const interior = homeInterior(h);
  return (
    c.x > interior.x && c.x < interior.x + interior.w &&
    c.y > interior.y && c.y < interior.y + interior.h
  );
}

/** LOD helper: cells this small on screen collapse to markers. */
export const MARKER_PX = 26;

export function cellScreenSize(cam: Camera, unitScale = 1): number {
  return CELL_W * unitScale * cam.zoom;
}

/** The viewer's own home (matches backend later; identity stub now). */
export function myHome(homes: HomeRegion[]): HomeRegion {
  return homes.find((h) => h.userId === 'me') ?? homes[0];
}

export type { LayoutCard };
