import { Camera, MIN_ZOOM, MAX_ZOOM } from './camera';

// Two separate spaces on one canvas: a public wall with an admin-set
// layout, and a private wall the user edits. Shared friend or team
// spaces can be added later as more destinations for Spaces.goTo().
//
// Zoom is free inside a space, and the zoom gesture is also the way
// across:
//
//   private wall: zoom out to `privateExitZoom` and keep zooming -> public
//   public wall:  zoom in  to `publicExitZoom`  and keep zooming -> private
//
// Keeping zooming is the verification. The switch happens only after
// `commitMs` of continued zooming past the exit zoom; pausing longer than
// ABANDON_MS cancels it. On arrival the camera is back at normal scale
// (ENTRY_ZOOM) in the destination space.

export type SpaceId = 'public' | 'private';

export interface SpaceSettings {
  /** In the private wall: zooming out to this zoom arms the switch to public. */
  privateExitZoom: number;
  /** In the public wall: zooming in to this zoom arms the switch to private. */
  publicExitZoom: number;
  /** Continued zooming past the exit zoom required before the switch happens (ms). */
  commitMs: number;
}

export const DEFAULTS: SpaceSettings = {
  privateExitZoom: 0.3,
  publicExitZoom: 2.5,
  commitMs: 300,
};

/** Zoom every space is entered at: normal scale, one cell is 162x100 px. */
export const ENTRY_ZOOM = 1;

/** A pause in zooming longer than this cancels an armed switch (ms). */
export const ABANDON_MS = 180;

/** The camera settles at normal scale over this long after a switch (ms). */
const LANDING_MS = 280;

const STORE_KEY = 'todaywall.spaces';

/** Valid range for each setting. The exit zooms stay inside the camera's clamps. */
const RANGES: Record<keyof SpaceSettings, [number, number]> = {
  privateExitZoom: [MIN_ZOOM * 1.5, ENTRY_ZOOM],
  publicExitZoom: [ENTRY_ZOOM * 1.2, MAX_ZOOM * 0.94],
  commitMs: [80, 1000],
};

function resolve(key: keyof SpaceSettings, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULTS[key];
  const [min, max] = RANGES[key];
  return Math.min(max, Math.max(min, value));
}

/** Settings with every value validated; missing or invalid ones use the defaults. */
export function resolveSettings(s: Partial<SpaceSettings> = {}): SpaceSettings {
  return {
    privateExitZoom: resolve('privateExitZoom', s.privateExitZoom),
    publicExitZoom: resolve('publicExitZoom', s.publicExitZoom),
    commitMs: resolve('commitMs', s.commitMs),
  };
}

export function loadSpaceSettings(): SpaceSettings {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return resolveSettings(raw ? (JSON.parse(raw) as Partial<SpaceSettings>) : {});
  } catch {
    return { ...DEFAULTS };
  }
}

function saveSpaceSettings(s: SpaceSettings): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    /* private mode or quota: the settings just don't persist */
  }
}

export class Spaces {
  current: SpaceId = 'public';

  /** 0..1: how far an armed switch is from happening. 0 when none is armed. */
  progress = 0;

  private values: SpaceSettings;
  private armed: SpaceId | null = null;
  private armedAt = 0;
  private lastZoomAt = 0;
  /** Where the camera was last centred in each space. Zoom is not kept. */
  private centres: Record<SpaceId, { x: number; y: number }> = {
    public: { x: 0, y: 0 },
    private: { x: 0, y: 0 },
  };

  constructor(
    private cam: Camera,
    private onChange: () => void,
    settings: SpaceSettings = loadSpaceSettings(),
  ) {
    this.values = settings;
  }

  get settings(): SpaceSettings {
    return this.values;
  }

  /** Change settings (validated and persisted). An armed switch is cancelled. */
  apply(patch: Partial<SpaceSettings>): void {
    this.values = resolveSettings({ ...this.values, ...patch });
    saveSpaceSettings(this.values);
    this.cancel();
  }

  /**
   * The user zoomed with the wheel or a pinch. Zooming in the direction
   * that leaves the current space, while already past its exit zoom,
   * arms the switch. Staying past the exit zoom for `commitMs` commits
   * it; zooming back or stopping cancels it.
   */
  userZoom(dir: 'in' | 'out'): void {
    const leaves = this.current === 'private' ? 'out' : 'in';
    if (dir !== leaves || !this.pastExitZoom()) {
      this.cancel();
      return;
    }
    const now = performance.now();
    if (!this.armed) {
      this.armed = this.current === 'private' ? 'public' : 'private';
      this.armedAt = now;
    }
    this.lastZoomAt = now;
    this.progress = Math.min(1, (now - this.armedAt) / this.values.commitMs);
    const target = this.armed;
    if (target && this.progress >= 1) this.goTo(target);
  }

  /** Call every frame: cancels an armed switch once the zooming has stopped. */
  tick(): void {
    if (this.armed && performance.now() - this.lastZoomAt > ABANDON_MS) this.cancel();
  }

  /** Switch now: the committed zoom gesture, or a button. */
  goTo(space: SpaceId): void {
    if (space === this.current) return;
    this.cancel();
    this.centres[this.current] = { x: this.cam.x, y: this.cam.y };
    this.current = space;

    // Carry the gesture's motion into the new space, then settle at
    // normal scale: zooming in lands small and grows, zooming out lands
    // large and shrinks.
    const { x, y } = this.centres[space];
    const from = space === 'private' ? ENTRY_ZOOM * 0.78 : ENTRY_ZOOM * 1.28;
    this.cam.jumpTo(x, y, from);
    this.cam.flyTo(x, y, ENTRY_ZOOM, LANDING_MS);
    this.onChange();
  }

  private pastExitZoom(): boolean {
    return this.current === 'private'
      ? this.cam.zoom <= this.values.privateExitZoom
      : this.cam.zoom >= this.values.publicExitZoom;
  }

  private cancel(): void {
    this.armed = null;
    this.progress = 0;
  }
}
