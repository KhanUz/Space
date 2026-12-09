// Shared world constants — single source of truth for the cell system.
// Server-side placement validation and client-side rendering must agree.

export const CELL = 100; // world units per cell edge

// Candidate cell shapes evaluated in research notes (docs/shape-research.md).
// RECTANGLE (w > h, ~1.618:1 golden ratio) chosen for M0.
export type CellShape = 'square' | 'rectangle' | 'hexagon';

export const CELL_SHAPE: CellShape = 'rectangle';

// Rectangle cell: width × height in world units (golden ratio).
export const CELL_W = CELL * 1.618; // ≈ 162
export const CELL_H = CELL;         // 100

/** Largest card, in cells. A selection is cut to this when it is dragged or resized. */
export const MAX_CARD_W = 10;
export const MAX_CARD_H = 5;
