import { Camera, MIN_ZOOM, MAX_ZOOM } from './camera';

// Two separate spaces on one canvas: a public wall with an admin-set
// layout, and a private wall the user edits. Shared friend or team
// spaces can be added later as more destinations for Spaces.goTo().
//
// Each space has an exit zoom: the private wall is left by zooming out
// to `privateExitZoom`, the public wall by zooming in to `publicExitZoom`.
// How the zoom gesture confirms the switch is the `confirm` setting:
//
//   hold (default): zoom is free past the exit zoom. Staying past it
//           while keeping zooming for `commitMs` switches.
//   bounce: the exit zoom is a limit. Zooming into it stops there and
//           bounces back into the space. Hitting it again within
//           `repeatMs` switches.
//
// On arrival the camera is back at normal scale (ENTRY_ZOOM).

export type SpaceId = 'public' | 'private';

/** How the zoom gesture confirms a switch; see the top of the file. */
export type ConfirmStyle = 'bounce' | 'hold';

export interface SpaceSettings {
  /** In the private wall: zooming out to this zoom reaches the limit (or arms the switch). */
  privateExitZoom: number;
  /** In the public wall: zooming in to this zoom reaches the limit (or arms the switch). */
  publicExitZoom: number;
  confirm: ConfirmStyle;
  /** 'hold' only: continued zooming past the exit zoom required before the switch happens (ms). */
  commitMs: number;
  /** 'bounce' only: hitting the limit again within this time after a bounce switches (ms). */
  repeatMs: number;
}

export const DEFAULTS: SpaceSettings = {
  privateExitZoom: 0.3,
  publicExitZoom: 2.5,
  confirm: 'hold',
  commitMs: 150,
  repeatMs: 1000,
};

/** Zoom every space is entered at: normal scale, one cell is 162x100 px. */
export const ENTRY_ZOOM = 1;

/** 'bounce': the zoom rebounds this fraction of the limit back into the space, over this long. */
const BOUNCE_FACTOR = 1.25;
const BOUNCE_MS = 240;

/** 'hold': a pause in zooming longer than this cancels an armed switch (ms). */
export const ABANDON_MS = 180;

/** After a switch the camera starts this multiple of normal scale, then settles there. */
const LANDING_FROM: Record<SpaceId, number> = { public: 1.28, private: 0.78 };
const LANDING_MS = 280;

const STORE_KEY = 'todaywall.spaces';

/**
 * Saved settings carry this number. Settings saved without it, or with
 * another one, are ignored: that is how changed defaults reach browsers
 * that already saved the old ones.
 */
const STORE_VERSION = 1;

/** Shape of the value in localStorage. */
interface StoredSettings {
  v: number;
  settings: SpaceSettings;
}

type NumberSetting = 'privateExitZoom' | 'publicExitZoom' | 'commitMs' | 'repeatMs';

/** Valid range for each numeric setting. */
const RANGES: Record<NumberSetting, [number, number]> = {
  // The exit zooms stay clear of where a landing starts (LANDING_FROM)
  // and inside the camera's hard clamps.
  privateExitZoom: [MIN_ZOOM * 1.5, 0.7],
  publicExitZoom: [1.3, MAX_ZOOM * 0.94],
  commitMs: [80, 1000],
  repeatMs: [300, 4000],
};

function resolveNumber(key: NumberSetting, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULTS[key];
  const [min, max] = RANGES[key];
  return Math.min(max, Math.max(min, value));
}

/** Settings with every value validated; missing or invalid ones use the defaults. */
export function resolveSettings(s: Partial<SpaceSettings> = {}): SpaceSettings {
  return {
    privateExitZoom: resolveNumber('privateExitZoom', s.privateExitZoom),
    publicExitZoom: resolveNumber('publicExitZoom', s.publicExitZoom),
    confirm: s.confirm === 'hold' ? 'hold' : 'bounce',
    commitMs: resolveNumber('commitMs', s.commitMs),
    repeatMs: resolveNumber('repeatMs', s.repeatMs),
  };
}

export function loadSpaceSettings(): SpaceSettings {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const stored = raw ? (JSON.parse(raw) as Partial<StoredSettings> | null) : null;
    if (stored?.v !== STORE_VERSION) return { ...DEFAULTS };
    return resolveSettings(stored.settings);
  } catch {
    return { ...DEFAULTS };
  }
}

function saveSpaceSettings(s: SpaceSettings): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ v: STORE_VERSION, settings: s }));
  } catch {
    /* private mode or quota: the settings just don't persist */
  }
  savedHook?.(s);
}

/** Called by the wall after every save, so the settings reach the account's shelf in the database. */
let savedHook: ((s: SpaceSettings) => void) | null = null;

export function onSpaceSettingsSaved(fn: (s: SpaceSettings) => void): void {
  savedHook = fn;
}

export class Spaces {
  current: SpaceId = 'public';

  /** 'hold' only: 0..1, how far an armed switch is from happening. 0 when none is armed. */
  progress = 0;

  /** Why the last switch was refused, or null when none was (goTo clears it). */
  refusal: string | null = null;

  /**
   * Set by the wall: when it answers who may enter, a switch asked by
   * the zoom gesture or anything else is refused with the reason. The
   * dock button checks first (to offer sign-in instead), the gesture
   * goes through here and bounces off.
   */
  guard: ((space: SpaceId) => string | null) | null = null;

  private values: SpaceSettings;
  /** 'hold' only: the space an armed switch would go to. */
  private armed: SpaceId | null = null;
  private armedAt = 0;
  private lastZoomAt = 0;
  /** 'bounce' only: when the limit was last hit. */
  private bouncedAt = -Infinity;

  constructor(
    private cam: Camera,
    private onChange: () => void,
    settings: SpaceSettings = loadSpaceSettings(),
  ) {
    this.values = settings;
    this.applyZoomLimits();
  }

  get settings(): SpaceSettings {
    return this.values;
  }

  /** Change settings (validated and persisted). A pending switch is cancelled. */
  apply(patch: Partial<SpaceSettings>): void {
    this.values = resolveSettings({ ...this.values, ...patch });
    saveSpaceSettings(this.values);
    this.cancel();
    this.applyZoomLimits();
  }

  /** Adopt a whole settings set (what a saved account brings on sign-in); persisted like apply. */
  replace(settings: SpaceSettings): void {
    this.values = resolveSettings(settings);
    saveSpaceSettings(this.values);
    this.cancel();
    this.applyZoomLimits();
  }

  /** The exit zoom of a space: its lowest (private) or highest (public) zoom with 'bounce'. */
  exitZoom(space: SpaceId = this.current): number {
    return space === 'private' ? this.values.privateExitZoom : this.values.publicExitZoom;
  }

  /** The user zoomed with the wheel or a pinch, after the zoom was applied. */
  userZoom(dir: 'in' | 'out'): void {
    if (this.values.confirm === 'bounce') this.bounceZoom(dir);
    else this.holdZoom(dir);
  }

  /** Call every frame. 'hold' only: cancels an armed switch once the zooming has stopped. */
  tick(): void {
    if (this.armed && performance.now() - this.lastZoomAt > ABANDON_MS) this.cancel();
  }

  /** Switch now: the confirmed zoom gesture, or a button. */
  goTo(space: SpaceId): void {
    if (space === this.current) return;
    // The destination's doorkeeper answers before anything moves; the
    // reason is shown by whoever asked (the wall listens for it).
    const refused = this.guard?.(space) ?? null;
    if (refused) {
      this.refusal = refused;
      this.onChange();
      return;
    }
    this.refusal = null;
    this.cancel();
    this.current = space;
    this.applyZoomLimits();

    // Every entry lands centred at the origin: the wall reads the same
    // way wherever the previous wall was left. The gesture's motion is
    // carried in: zooming in lands small and grows, zooming out lands
    // large and shrinks.
    const from = Math.min(
      this.cam.maxZoom,
      Math.max(this.cam.minZoom, ENTRY_ZOOM * LANDING_FROM[space]),
    );
    this.cam.jumpTo(0, 0, from);
    this.cam.flyTo(0, 0, ENTRY_ZOOM, LANDING_MS);
    this.onChange();
  }

  /**
   * 'bounce' style. The camera cannot zoom past the exit zoom, so a zoom
   * towards it that ends exactly on the exit zoom hit the limit. The
   * first hit bounces back into the space; a second hit within
   * `repeatMs` switches.
   */
  private bounceZoom(dir: 'in' | 'out'): void {
    const towardsLimit = this.current === 'private' ? 'out' : 'in';
    if (dir !== towardsLimit || this.cam.zoom !== this.exitZoom()) return;

    const now = performance.now();
    if (now - this.bouncedAt <= this.values.repeatMs) {
      this.goTo(this.current === 'private' ? 'public' : 'private');
      return;
    }
    this.bouncedAt = now;

    const limit = this.exitZoom();
    const back = this.current === 'private' ? limit * BOUNCE_FACTOR : limit / BOUNCE_FACTOR;
    this.cam.flyTo(this.cam.x, this.cam.y, back, BOUNCE_MS);
  }

  /**
   * 'hold' style. Zooming in the direction that leaves the current
   * space, while already past its exit zoom, arms the switch. Staying
   * past the exit zoom for `commitMs` commits it; zooming back or
   * stopping cancels it.
   */
  private holdZoom(dir: 'in' | 'out'): void {
    const leaves = this.current === 'private' ? 'out' : 'in';
    const past = this.current === 'private'
      ? this.cam.zoom <= this.values.privateExitZoom
      : this.cam.zoom >= this.values.publicExitZoom;
    if (dir !== leaves || !past) {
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

  /**
   * Give the camera its zoom limits. With 'bounce' the exit zoom of the
   * current space is a limit; with 'hold' zoom is free up to the camera's
   * hard clamps. A zoom outside the new limits is pulled back inside.
   */
  private applyZoomLimits(): void {
    const wall = this.values.confirm === 'bounce';
    this.cam.minZoom =
      wall && this.current === 'private' ? this.values.privateExitZoom : MIN_ZOOM;
    this.cam.maxZoom =
      wall && this.current === 'public' ? this.values.publicExitZoom : MAX_ZOOM;
    const z = this.cam.zoom;
    if (z < this.cam.minZoom || z > this.cam.maxZoom) {
      const inside = Math.min(this.cam.maxZoom, Math.max(this.cam.minZoom, z));
      this.cam.jumpTo(this.cam.x, this.cam.y, inside);
    }
  }

  private cancel(): void {
    this.armed = null;
    this.progress = 0;
    this.bouncedAt = -Infinity;
  }
}
