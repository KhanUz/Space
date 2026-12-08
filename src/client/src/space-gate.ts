import type { Camera } from './camera';

// Two worlds, one canvas — with SEPARATE zoom ranges.
//
// The problem this solves: with a single raw zoom, public space lives
// entirely below the threshold, so its cells always render smaller than
// private cells ever do. Instead, each space has its own zoom band and
// the "threshold" is the handoff point:
//
//   public:  zoom in [PUB_MIN, HANDOFF)   — view is a magnified window
//            over the public wall; cells are LARGE in world units, so
//            on-screen cell size ≈ private's default even while the
//            camera is "zoomed out" in navigation terms.
//   private: zoom in [HANDOFF, PRIV_MAX]
//
// Crossing the handoff by keep-zooming ("zoom past the edge") triggers a
// space transition. The threshold is user-settable (it maps to the
// handoff zoom) and persisted.

export type SpaceMode = 'public' | 'private';

export interface SpaceSettings {
  /**
   * Handoff zoom between the spaces (the old "threshold"). Public zoom
   * tops out just below it; private zoom starts here.
   */
  threshold: number;
  /** Play the fade transition when crossing (demo juice). */
  transition: boolean;
}

const DEFAULTS: SpaceSettings = { threshold: 0.9, transition: true };
const STORE_KEY = 'todaywall.space';

/** Public navigation range. */
export const PUB_MIN = 0.3;
/** Private navigation range. */
export const PRIV_MAX = 2.2;

export function loadSpaceSettings(): SpaceSettings {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return { ...DEFAULTS };
    const p = JSON.parse(raw) as Partial<SpaceSettings>;
    return {
      threshold: clampThreshold(Number(p.threshold ?? DEFAULTS.threshold)),
      transition: p.transition ?? DEFAULTS.transition,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSpaceSettings(s: SpaceSettings): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    /* non-fatal */
  }
}

export function clampThreshold(v: number): number {
  if (!Number.isFinite(v)) return DEFAULTS.threshold;
  return Math.min(1.8, Math.max(PUB_MIN * 1.15, v));
}

/**
 * World-scale compensation for public space.
 *
 * Public cells are authored LARGE in world units so that at typical
 * public zooms their on-screen size matches private's default. At zoom z,
 * a public cell of world size CELL_W_WORLD renders at
 * CELL_W_WORLD * z CSS px. We pick CELL_W_WORLD so that at the middle of
 * the public band it equals private's on-screen size at zoom 1:
 *
 *   CELL_W_WORLD * midPublicZoom == CELL_W_PRIVATE * 1
 */
export function publicWorldScale(threshold: number): number {
  const mid = Math.sqrt(PUB_MIN * threshold); // geometric middle of public band
  return 1 / mid; // multiply world sizes by this for public cells
}

/**
 * Tracks which space the camera is in. Camera zoom limits are swapped
 * when the mode changes, so each space navigates within its own band.
 */
export class SpaceGate {
  mode: SpaceMode;
  private settings: SpaceSettings;
  private listeners = new Set<(mode: SpaceMode) => void>();

  constructor(private cam: Camera, settings: SpaceSettings = loadSpaceSettings()) {
    this.settings = settings;
    this.mode = cam.zoom >= settings.threshold ? 'private' : 'public';
    this.applyZoomBand();
  }

  get threshold(): number {
    return this.settings.threshold;
  }

  get settings_(): SpaceSettings {
    return this.settings;
  }

  /** Update settings (persisted); swaps zoom band; may flip mode. */
  apply(next: SpaceSettings): void {
    this.settings = {
      threshold: clampThreshold(next.threshold),
      transition: next.transition,
    };
    saveSpaceSettings(this.settings);
    this.applyZoomBand();
    // If current zoom is outside the (new) band for the current mode,
    // switch mode without animation (slider-driven).
    const z = this.cam.zoom;
    const want: SpaceMode = z >= this.settings.threshold ? 'private' : 'public';
    if (want !== this.mode) this.setMode(want);
  }

  /** Call on every camera change (cheap; emits on flips). */
  update(): void {
    const want: SpaceMode = this.cam.zoom >= this.settings.threshold ? 'private' : 'public';
    if (want !== this.mode) this.setMode(want);
  }

  private applyZoomBand(): void {
    const th = this.settings.threshold;
    if (this.mode === 'public') {
      this.cam.minZoom = PUB_MIN;
      this.cam.maxZoom = th;
    } else {
      this.cam.minZoom = th;
      this.cam.maxZoom = PRIV_MAX;
    }
  }

  private setMode(mode: SpaceMode): void {
    this.mode = mode;
    this.applyZoomBand();
    for (const fn of this.listeners) fn(mode);
  }

  onTransition(fn: (mode: SpaceMode) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Force a switch with camera flight (HUD buttons). */
  goTo(mode: SpaceMode, homeX = 0, homeY = 0): void {
    if (mode === 'private') {
      this.cam.flyTo(homeX, homeY, Math.max(this.settings.threshold, 1), 500);
    } else {
      const z = Math.sqrt(PUB_MIN * this.settings.threshold); // middle of public band
      this.cam.flyTo(0, 0, z, 500);
    }
  }
}
