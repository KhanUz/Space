// Camera: world <-> screen transforms, pan, zoom-to-cursor, inertia.
// World units are arbitrary; 1 world unit = 1 CSS pixel at zoom 1.
// Keep this file free of rendering code — pure math + input handling.

export interface Vec2 {
  x: number;
  y: number;
}

/** Hard zoom clamps, the same in every space. */
export const MIN_ZOOM = 0.04;
export const MAX_ZOOM = 8;

/** True when an event landed on a control inside a card, which keeps its click. */
export function isControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('a, button, input, select, textarea') !== null;
}

export class Camera {
  /** World position at the center of the viewport. */
  x = 0;
  y = 0;
  zoom = 1;

  /**
   * When true, pointer-driven panning is suspended (e.g. while the wall
   * drags a card). Programmatic moves (flyTo, clamps) still work.
   */
  locked = false;

  /**
   * When false, a one-finger drag never pans (e.g. while the selection
   * tool draws its rectangle). Wheel and pinch zoom still work.
   */
  panEnabled = true;

  minZoom = MIN_ZOOM;
  maxZoom = MAX_ZOOM;

  /**
   * The user zoomed with the wheel or a pinch, after the zoom is applied.
   * Programmatic moves (flyTo, jumpTo) do not fire it, so an animation
   * can never be mistaken for the zoom gesture that switches spaces.
   */
  onUserZoom: ((dir: 'in' | 'out') => void) | null = null;

  private vx = 0;
  private vy = 0;
  private raf = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private onChange: () => void,
    /**
     * Element that receives pointer input: the canvas, or a stage that
     * contains it and the card layer.
     */
    private input: HTMLElement = canvas,
  ) {
    this.attachInput();
  }

  /** Viewport size in CSS pixels. */
  get vw(): number {
    return this.canvas.clientWidth;
  }
  get vh(): number {
    return this.canvas.clientHeight;
  }

  // ---- transforms ----

  /** World -> screen (CSS px). */
  worldToScreen(wx: number, wy: number): Vec2 {
    return {
      x: (wx - this.x) * this.zoom + this.vw / 2,
      y: (wy - this.y) * this.zoom + this.vh / 2,
    };
  }

  /** Screen (CSS px) -> world. */
  screenToWorld(sx: number, sy: number): Vec2 {
    return {
      x: (sx - this.vw / 2) / this.zoom + this.x,
      y: (sy - this.vh / 2) / this.zoom + this.y,
    };
  }

  // ---- navigation ----

  panBy(dxPx: number, dyPx: number): void {
    this.x -= dxPx / this.zoom;
    this.y -= dyPx / this.zoom;
    this.onChange();
  }

  /** Zoom keeping the world point under the cursor stationary. */
  zoomAt(sx: number, sy: number, factor: number): void {
    const dir: 'in' | 'out' | null = factor > 1 ? 'in' : factor < 1 ? 'out' : null;
    const before = this.screenToWorld(sx, sy);
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.zoom * factor));
    const after = this.screenToWorld(sx, sy);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.onChange();
    if (dir) this.onUserZoom?.(dir);
  }

  /** Animated flight to center on a world point at a target zoom. */
  flyTo(wx: number, wy: number, targetZoom = this.zoom, ms = 450): void {
    cancelAnimationFrame(this.raf);
    const sx = this.x, sy = this.y, sz = this.zoom;
    const t0 = performance.now();
    const ease = (t: number) => 1 - Math.pow(1 - t, 3); // easeOutCubic

    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const k = ease(t);
      this.x = sx + (wx - sx) * k;
      this.y = sy + (wy - sy) * k;
      this.zoom = Math.exp(Math.log(sz) + (Math.log(targetZoom) - Math.log(sz)) * k);
      this.onChange();
      if (t < 1) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  /** Instantly set the camera (plane swaps use this). */
  jumpTo(wx: number, wy: number, zoom: number): void {
    cancelAnimationFrame(this.raf);
    this.x = wx;
    this.y = wy;
    this.zoom = zoom;
    this.onChange();
  }

  // ---- input ----

  private attachInput(): void {
    const el = this.input;

    let dragging = false;
    let lastX = 0, lastY = 0;
    let moved = false;

    // A press on a control inside a card is left to the control.
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.locked || !this.panEnabled || isControl(e.target)) return;
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
      cancelAnimationFrame(this.raf);
      this.vx = this.vy = 0;
      // A synthetic or already-ended pointer has nothing to capture.
      try { el.setPointerCapture(e.pointerId); } catch { /* no active pointer */ }
    });

    el.addEventListener('pointermove', (e) => {
      if (!dragging || this.locked || !this.panEnabled) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (dx !== 0 || dy !== 0) {
        moved = true;
        this.panBy(dx, dy);
        this.vx = dx;
        this.vy = dy;
      }
    });

    const endDrag = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      try { el.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      if (moved && (Math.abs(this.vx) > 2 || Math.abs(this.vy) > 2)) this.inertia();
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);

    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.002));
      },
      { passive: false },
    );

    // Two-finger pinch zoom (mobile).
    let pinch: { d: number; cx: number; cy: number } | null = null;
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        const [a, b] = [e.touches[0], e.touches[1]];
        pinch = {
          d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
          cx: (a.clientX + b.clientX) / 2,
          cy: (a.clientY + b.clientY) / 2,
        };
      }
    });
    el.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && pinch) {
        e.preventDefault();
        const [a, b] = [e.touches[0], e.touches[1]];
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        const rect = el.getBoundingClientRect();
        this.zoomAt(
          pinch.cx - rect.left,
          pinch.cy - rect.top,
          d / pinch.d,
        );
        pinch.d = d;
      }
    }, { passive: false });
    el.addEventListener('touchend', () => { pinch = null; });
  }

  private inertia(): void {
    cancelAnimationFrame(this.raf);
    const step = () => {
      this.vx *= 0.92;
      this.vy *= 0.92;
      if (Math.abs(this.vx) < 0.5 && Math.abs(this.vy) < 0.5) return;
      this.panBy(this.vx, this.vy);
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
}
