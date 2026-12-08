import type { Camera } from './camera';

// Two worlds, one canvas. Which one is on screen is decided by the zoom
// level crossing a threshold. The threshold is user-settable (settings
// persist in localStorage); the layout *inside* each world differs:
// public layout is server-defined (admin, later — hardcoded rect now),
// private layout is user-editable.

export type SpaceMode = 'public' | 'private';

export interface SpaceSettings {
  /** Zoom threshold; at zoom < threshold → public, ≥ threshold → private. */
  threshold: number;
  /** Show the transition when crossing the threshold (demo juice). */
  transition: boolean;
}

const DEFAULTS: SpaceSettings = { threshold: 0.9, transition: true };
const STORE_KEY = 'todaywall.space';

export function loadSpaceSettings(): SpaceSettings {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<SpaceSettings>;
    return {
      threshold: clampThreshold(Number(parsed.threshold ?? DEFAULTS.threshold)),
      transition: parsed.transition ?? DEFAULTS.transition,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSpaceSettings(s: SpaceSettings): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    /* private mode / quota — settings just don't persist */
  }
}

export function clampThreshold(v: number): number {
  if (!Number.isFinite(v)) return DEFAULTS.threshold;
  return Math.min(2.5, Math.max(0.12, v));
}

/**
 * Tracks which space the camera is in and emits transitions.
 * The threshold is live-adjustable: changing it may immediately
 * flip the current mode on the next update.
 */
export class SpaceGate {
  mode: SpaceMode;
  private settings: SpaceSettings;
  private listeners = new Set<(mode: SpaceMode) => void>();

  constructor(
    private cam: Camera,
    settings: SpaceSettings = loadSpaceSettings(),
  ) {
    this.settings = settings;
    this.mode = cam.zoom < settings.threshold ? 'public' : 'private';
  }

  get threshold(): number {
    return this.settings.threshold;
  }

  get settings_(): SpaceSettings {
    return this.settings;
  }

  /** Update settings (persisted); mode flips immediately if crossed. */
  apply(next: SpaceSettings): void {
    this.settings = {
      threshold: clampThreshold(next.threshold),
      transition: next.transition,
    };
    saveSpaceSettings(this.settings);
    this.evaluate(true);
  }

  /** Call on every camera change. Emits 'transition' on mode flips. */
  update(): 'transition' | null {
    return this.evaluate(false);
  }

  private evaluate(force: boolean): 'transition' | null {
    const next: SpaceMode = this.cam.zoom < this.settings.threshold ? 'public' : 'private';
    if (next !== this.mode) {
      const prev = this.mode;
      this.mode = next;
      if (force || this.settings.transition) {
        for (const fn of this.listeners) fn(next);
        return prev === 'public' ? 'transition' : 'transition';
      }
    }
    return null;
  }

  /** Subscribe to mode transitions. Returns unsubscribe. */
  onTransition(fn: (mode: SpaceMode) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Force a switch (e.g. "My home" button) with camera flight. */
  goTo(mode: SpaceMode, homeX = 0, homeY = 0): void {
    if (mode === 'private') {
      // Land above the threshold so the gate flips.
      this.cam.flyTo(homeX, homeY, Math.max(this.settings.threshold, 1), 500);
    } else {
      // Zoom out well below the threshold.
      this.cam.flyTo(0, 0, Math.min(this.settings.threshold * 0.5, 0.5), 500);
    }
  }
}
