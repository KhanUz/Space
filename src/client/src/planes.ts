import { Camera, type Vec2 } from './camera';
import { CELL_W, CELL_H } from '../../shared/coords';
import type { LayoutCard } from './layouts';
import {
  HOME_SIZE, myHome, homeAt, plateCenter, plateInterior, interiorBounds,
  type HomeRegion,
} from './world';

// Plane controller: which plane is the camera on (map | interior:<id>),
// and the enter/exit crossings that swap planes at matched scale.

export type PlaneId = string; // 'map' | 'home:me' | 'home:alice' ...

export class Planes {
  current: PlaneId = 'map';
  private lastZoomTick = 0;
  private prevZoom: number;

  static readonly COMMIT_MS = 550;
  static readonly ABANDON_MS = 320;

  /** 0..1 progress of the current enter/exit attempt. */
  progress = 0;
  private pendingTarget: PlaneId | null = null;
  private pendingStart = 0;

  constructor(
    private cam: Camera,
    private homes: HomeRegion[],
    private cardsOf: (homeId: string) => LayoutCard[],
    private onPlaneChange: (id: PlaneId) => void,
  ) {
    this.prevZoom = cam.zoom;
  }

  get homeId(): string | null {
    return this.current === 'map' ? null : this.current.slice('home:'.length);
  }

  get home(): HomeRegion | null {
    const id = this.homeId;
    return id ? this.homes.find((h) => h.userId === id) ?? null : null;
  }

  // ---- entry geometry ----

  /** Map-space camera state matching an interior camera state. */
  private mapAnalogOf(interior: { x: number; y: number; zoom: number }, h: HomeRegion) {
    const plate = plateInterior(h);
    // Interior point -> fraction across used bounds -> point on plate
    const bounds = interiorBounds(this.cardsOf(h.userId));
    const fx = (interior.x - bounds.x) / Math.max(1, bounds.w);
    const fy = (interior.y - bounds.y) / Math.max(1, bounds.h);
    return {
      x: plate.x + fx * plate.w,
      y: plate.y + fy * plate.h,
      // scale match: interior zoom * (plate.w / bounds.w)
      zoom: interior.zoom * (plate.w / Math.max(1, bounds.w)),
    };
  }

  /** Interior camera state matching a map-space view of the plate. */
  private interiorAnalogOf(map: { x: number; y: number; zoom: number }, h: HomeRegion) {
    const plate = plateInterior(h);
    const bounds = interiorBounds(this.cardsOf(h.userId));
    const fx = (map.x - plate.x) / plate.w;
    const fy = (map.y - plate.y) / plate.h;
    return {
      x: bounds.x + fx * bounds.w,
      y: bounds.y + fy * bounds.h,
      zoom: map.zoom * (bounds.w / plate.w),
    };
  }

  // ---- enter / exit ----

  /** Attempt enter while zooming into own plate; exit while zooming out inside. */
  update(): void {
    const z = this.cam.zoom;
    const dir: 'in' | 'out' | null = z < this.prevZoom ? 'out' : z > this.prevZoom ? 'in' : null;
    this.prevZoom = z;
    const now = performance.now();

    if (this.pendingTarget) {
      // reversed direction cancels
      const wantDir: 'in' | 'out' = this.pendingTarget === 'map' ? 'out' : 'in';
      if (dir !== null && dir !== wantDir) this.cancel();
      else if (dir !== null) this.lastZoomTick = now;
      this.refresh(now);
      return;
    }

    if (this.current === 'map') {
      const me = myHome(this.homes);
      if (dir !== 'in' || !me) return;
      // zoomed into own plate until it overflows the viewport?
      const plate = plateInterior(me);
      const wpx = plate.w * this.cam.zoom;
      const hpx = plate.h * this.cam.zoom;
      const fill = Math.min(this.cam.vw / wpx, this.cam.vh / hpx);
      if (fill >= 1) {
        this.begin('home:' + me.userId, 'in', now);
      }
    } else {
      if (dir !== 'out') return;
      // interior used-bounds smaller than viewport*EXIT_FIT → arm exit
      const h = this.home!;
      const bounds = interiorBounds(this.cardsOf(h.userId));
      const wpx = bounds.w * this.cam.zoom;
      const hpx = bounds.h * this.cam.zoom;
      const fit = Math.max(wpx / this.cam.vw, hpx / this.cam.vh);
      if (fit <= 0.9) {
        this.begin('map', 'out', now);
      }
    }
  }

  /** Hard-clamp zoom attempts feed intent directly (no delta). */
  zoomIntent(dir: 'in' | 'out'): void {
    if (this.pendingTarget) {
      this.lastZoomTick = performance.now();
      this.refresh(performance.now());
      return;
    }
    const now = performance.now();
    if (this.current === 'map' && dir === 'in') {
      const me = myHome(this.homes);
      if (me) this.begin('home:' + me.userId, 'in', now);
    } else if (this.current !== 'map' && dir === 'out') {
      this.begin('map', 'out', now);
    }
  }

  private begin(target: PlaneId, _dir: 'in' | 'out', now: number): void {
    if (this.pendingTarget === target) return;
    this.pendingTarget = target;
    this.pendingStart = now;
    this.lastZoomTick = now;
    this.progress = 0;
  }

  private refresh(now: number): void {
    this.progress = Math.min(1, (now - this.pendingStart) / Planes.COMMIT_MS);
    if (this.progress >= 1) {
      const target = this.pendingTarget!;
      this.cancel();
      this.switchTo(target);
    }
  }

  /** rAF: abandon stale attempts. */
  tick(): void {
    if (this.pendingTarget && performance.now() - this.lastZoomTick > Planes.ABANDON_MS) {
      this.cancel();
    }
  }

  private cancel(): void {
    this.pendingTarget = null;
    this.progress = 0;
  }

  /** Swap planes now, matching camera scale to the analog view. */
  switchTo(id: PlaneId): void {
    const mapState = { x: this.cam.x, y: this.cam.y, zoom: this.cam.zoom };
    const from = this.current;
    if (from === 'map' && id.startsWith('home:')) {
      const h = this.homes.find((x) => x.userId === id.slice(5));
      if (!h) return;
      const interior = this.interiorAnalogOf(mapState, h);
      this.current = id;
      this.cam.jumpTo(interior.x, interior.y, Math.min(4, Math.max(0.8, interior.zoom)));
    } else if (from.startsWith('home:') && id === 'map') {
      const h = this.home!;
      const analog = this.mapAnalogOf(mapState, h);
      this.current = 'map';
      this.cam.jumpTo(analog.x, analog.y, Math.min(2, Math.max(0.1, analog.zoom)));
    }
    this.onPlaneChange(this.current);
  }

  /** HUD buttons: fly to overview / fly into own interior. */
  flyHome(h: HomeRegion): void {
    const interior = interiorBounds(this.cardsOf(h.userId));
    const fit = Math.min(this.cam.vw / (interior.w * 1.15), this.cam.vh / (interior.h * 1.15));
    this.current = 'home:' + h.userId;
    this.cam.flyTo(
      interior.x + interior.w / 2,
      interior.y + interior.h / 2,
      Math.min(3, Math.max(0.6, fit)),
      550,
    );
    this.onPlaneChange(this.current);
  }

  flyMap(center?: Vec2): void {
    this.current = 'map';
    const c = center ?? plateCenter(myHome(this.homes));
    this.cam.flyTo(c.x, c.y, 0.5, 550);
    this.onPlaneChange(this.current);
  }

  /** World point under viewport center, in CURRENT plane cells. */
  centerCell(): { x: number; y: number } {
    const c = this.cam.screenToWorld(this.cam.vw / 2, this.cam.vh / 2);
    return { x: Math.floor(c.x / CELL_W), y: Math.floor(c.y / CELL_H) };
  }

  /** Is `cell` placeable by user in current plane? */
  canPlace(cell: { x: number; y: number }): boolean {
    if (this.current === 'map') return !homeAt(this.homes, cell.x, cell.y);
    return true; // own interior: everything placeable (backend refines)
  }

  static readonly HOME_SIZE = HOME_SIZE;
}
