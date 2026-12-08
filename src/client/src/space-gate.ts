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

/** Public navigation range — wide: from world overview to near-private detail. */
export const PUB_MIN = 0.12;
/** Private navigation range — wide: from detail up to 6× magnification. */
export const PRIV_MAX = 6;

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
  return Math.min(4.5, Math.max(PUB_MIN * 1.3, v));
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
 *
 * Space switches are deliberate: keep-zooming past a band edge enters a
 * "switching" state that visually counts down; keep zooming through the
 * countdown to actually cross. Release the zoom (stop scrolling for
 * COMMIT_MS) and the camera bounces back into the current space — so a
 * stray wheel flick never strands the user in another space.
 */
export class SpaceGate {
  mode: SpaceMode;
  private settings: SpaceSettings;
  private listeners = new Set<(mode: SpaceMode) => void>();

  /** Time of continuous keep-zooming required to cross (ms). */
  static readonly COMMIT_MS = 700;
  /** How long since the last zoom tick before we abandon a switch. */
  static readonly ABANDON_MS = 350;

  /** 0..1 progress through the commitment countdown; 0 when idle. */
  switchProgress = 0;
  private switchTarget: SpaceMode | null = null;
  private switchStart = 0;
  private lastTick = 0;
  private bounceBack: { zoom: number } | null = null;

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
    this.cancelSwitch();
    // If current zoom is outside the (new) band for the current mode,
    // switch mode without animation (slider-driven).
    const z = this.cam.zoom;
    const want: SpaceMode = z >= this.settings.threshold ? 'private' : 'public';
    if (want !== this.mode) this.setMode(want);
  }

  /** Call on every camera change (cheap; emits on flips). */
  update(): void {
    // Abandon an in-progress switch if zooming stopped.
    if (this.switchTarget && performance.now() - this.lastTick > SpaceGate.ABANDON_MS) {
      this.cancelSwitch();
    }
    const want: SpaceMode = this.cam.zoom >= this.settings.threshold ? 'private' : 'public';
    if (want !== this.mode) this.setMode(want);
  }

  /**
   * Feed zoom intent: call from camera when the user keeps zooming
   * against the band limit. Continuous ticks build commitment; when the
   * countdown completes, the space actually changes.
   */
  zoomIntent(dir: 'in' | 'out'): void {
    const now = performance.now();
    const wantDir: 'in' | 'out' = this.mode === 'public' ? 'in' : 'out';
    if (dir !== wantDir) return;

    // Bounce-back check: user committed then changed their mind before…
    if (this.bounceBack) {
      // …we even started counting: just refresh the timer.
      this.bounceBack = { zoom: this.bounceBack.zoom };
    }

    if (!this.switchTarget) {
      this.switchTarget = this.mode === 'public' ? 'private' : 'public';
      this.switchStart = now;
    }
    this.lastTick = now;
    this.switchProgress = Math.min(1, (now - this.switchStart) / SpaceGate.COMMIT_MS);
    if (this.switchProgress >= 1) {
      const target = this.switchTarget;
      this.cancelSwitch();
      this.goTo(target, 0, 0);
    }
  }

  /** Call periodically (rAF) to decay an abandoned switch smoothly. */
  tick(): void {
    if (this.switchTarget && performance.now() - this.lastTick > SpaceGate.ABANDON_MS) {
      this.cancelSwitch();
    }
  }

  private cancelSwitch(): void {
    this.switchTarget = null;
    this.switchProgress = 0;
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
    this.cancelSwitch();
    this.applyZoomBand();
    for (const fn of this.listeners) fn(mode);
  }

  onTransition(fn: (mode: SpaceMode) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Force a switch with camera flight (HUD buttons; skips commitment). */
  goTo(mode: SpaceMode, homeX = 0, homeY = 0): void {
    this.cancelSwitch();
    if (mode === 'private') {
      this.cam.flyTo(homeX, homeY, Math.max(this.settings.threshold, 1), 500);
    } else {
      const z = Math.sqrt(PUB_MIN * this.settings.threshold); // middle of public band
      this.cam.flyTo(0, 0, z, 500);
    }
  }
}
