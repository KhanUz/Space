import { Camera } from './camera';
import { SpatialIndex, cellRect, visibleCells, cellAt, type Entity } from './spatial';
import { CELL_W, CELL_H } from '../../shared/coords';

// Demo entities occupying cells (until the backend feeds real cards).
interface Block extends Entity {
  label: string;
  hue: number;
}

export class Wall {
  private ctx: CanvasRenderingContext2D;
  private cam: Camera;
  private index = new SpatialIndex<Block>();
  private hover: string | null = null;
  private dirty = true;
  private hud: HTMLElement;
  private dpr = 1;

  constructor(
    private canvas: HTMLCanvasElement,
    hud: HTMLElement,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;
    this.hud = hud;
    this.cam = new Camera(canvas, () => { this.dirty = true; });

    this.seedDemo();
    this.attachResize();
    this.attachHoverClick();

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---- demo data ----

  private seedDemo(): void {
    const colors = [210, 150, 30, 280, 0, 120, 180, 60];
    let n = 0;
    // Scattered blocks across a few cells near origin.
    for (let cy = -3; cy <= 3; cy++) {
      for (let cx = -4; cx <= 4; cx++) {
        if ((cx * 7 + cy * 13 + (n % 5)) % 3 !== 0) continue; // pseudo-scatter
        this.index.insert({
          id: `demo-${cx}-${cy}`,
          cx, cy,
          label: `${cx},${cy}`,
          hue: colors[n++ % colors.length],
        });
      }
    }
  }

  // ---- sizing ----

  private attachResize(): void {
    const fit = () => {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = this.canvas.getBoundingClientRect();
      this.canvas.width = Math.round(rect.width * this.dpr);
      this.canvas.height = Math.round(rect.height * this.dpr);
      this.dirty = true;
    };
    new ResizeObserver(fit).observe(this.canvas);
    fit();
  }

  // ---- interaction ----

  private attachHoverClick(): void {
    this.canvas.addEventListener('pointermove', (e) => {
      if (e.buttons !== 0) return; // skip while panning
      const rect = this.canvas.getBoundingClientRect();
      const w = this.cam.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const c = cellAt(w.x, w.y);
      const block = this.index.inCell(c.x, c.y)[0];
      const id = block?.id ?? null;
      if (id !== this.hover) {
        this.hover = id;
        this.dirty = true;
        this.canvas.style.cursor = block ? 'pointer' : 'default';
      }
    });

    this.canvas.addEventListener('click', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const w = this.cam.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const c = cellAt(w.x, w.y);
      const block = this.index.inCell(c.x, c.y)[0];
      console.log('cell', c, 'block', block?.id ?? null);
      this.updateHud(c.x, c.y, block?.label);
    });
  }

  private updateHud(cx: number, cy: number, label?: string): void {
    this.hud.textContent =
      `cell  (${cx}, ${cy})\n` +
      `block ${label ?? '—'}\n` +
      `cam   (${this.cam.x.toFixed(0)}, ${this.cam.y.toFixed(0)}) ×${this.cam.zoom.toFixed(2)}`;
  }

  // ---- rendering ----

  private loop(): void {
    if (this.dirty) {
      this.draw();
      this.dirty = false;
    }
    requestAnimationFrame(this.loop);
  }

  private draw(): void {
    const { ctx, cam, canvas } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);

    // Visible world rect.
    const topLeft = cam.screenToWorld(0, 0);
    const bottomRight = cam.screenToWorld(cam.vw, cam.vh);
    const view = { x: topLeft.x, y: topLeft.y, w: bottomRight.x - topLeft.x, h: bottomRight.y - topLeft.y };

    this.drawGrid(view);
    this.drawBlocks(view);
  }

  private drawGrid(view: { x: number; y: number; w: number; h: number }): void {
    const { ctx, cam } = this;
    const { cx0, cy0, cx1, cy1 } = visibleCells(view.x, view.y, view.w, view.h);

    // Cull far-out cells at low zoom to avoid stroking thousands of lines.
    const step = cam.zoom < 0.15 ? 5 : cam.zoom < 0.4 ? 2 : 1;

    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(139, 148, 158, 0.14)';

    for (let cx = Math.ceil(cx0 / step) * step; cx <= cx1; cx += step) {
      const sx = cam.worldToScreen(cx * CELL_W, 0).x;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, cam.vh);
      ctx.stroke();
    }
    for (let cy = Math.ceil(cy0 / step) * step; cy <= cy1; cy += step) {
      const sy = cam.worldToScreen(0, cy * CELL_H).y;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(cam.vw, sy);
      ctx.stroke();
    }

    // Origin crosshair.
    const o = cam.worldToScreen(0, 0);
    ctx.strokeStyle = 'rgba(88, 166, 255, 0.5)';
    ctx.beginPath();
    ctx.moveTo(o.x - 8, o.y); ctx.lineTo(o.x + 8, o.y);
    ctx.moveTo(o.x, o.y - 8); ctx.lineTo(o.x, o.y + 8);
    ctx.stroke();
  }

  private drawBlocks(view: { x: number; y: number; w: number; h: number }): void {
    const { ctx, cam } = this;
    const blocks = this.index.queryRect(view.x - 50, view.y - 50, view.w + 100, view.h + 100);

    for (const b of blocks) {
      const r = cellRect(b.cx, b.cy);
      const p = cam.worldToScreen(r.x, r.y);
      const w = r.w * cam.zoom;
      const h = r.h * cam.zoom;
      if (p.x + w < 0 || p.y + h < 0 || p.x > cam.vw || p.y > cam.vh) continue;

      const hovered = b.id === this.hover;

      ctx.fillStyle = `hsl(${b.hue} 45% ${hovered ? 38 : 28}%)`;
      ctx.strokeStyle = hovered ? 'rgba(255, 255, 255, 0.9)' : `hsl(${b.hue} 60% 55% / 0.8)`;
      ctx.lineWidth = hovered ? 2 : 1;

      const pad = 3 * cam.zoom;
      ctx.beginPath();
      ctx.roundRect(p.x + pad, p.y + pad, w - pad * 2, h - pad * 2, 6 * cam.zoom);
      ctx.fill();
      ctx.stroke();

      if (w > 56) {
        ctx.fillStyle = 'rgba(230, 237, 243, 0.92)';
        ctx.font = `${Math.max(10, 13 * cam.zoom)}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.label, p.x + w / 2, p.y + h / 2);
      }
    }
  }
}
