import { Camera } from './camera';
import { SpatialIndex, visibleCells, cellAt, type Entity } from './spatial';
import { CELL_W, CELL_H } from '../../shared/coords';
import {
  SpaceGate, loadSpaceSettings, clampThreshold, publicWorldScale, type SpaceMode,
} from './space-gate';
import {
  publicLayout, loadPrivateLayout, savePrivateLayout, moveCard, resizeCard,
  type LayoutCard,
} from './layouts';

// What gets drawn per card on the world layer (both render paths draw
// the same plate rect; HTML-in-canvas paints real card content later).

interface Block extends Entity {
  label: string;
  kind: LayoutCard['kind'];
  wCells: number;
  hCells: number;
  /** world-units per cell for this block (public cells are bigger) */
  unitW: number;
  unitH: number;
}

const KIND_HUE: Record<LayoutCard['kind'], number> = {
  news: 210,
  event: 280,
  comment: 60,
  note: 150,
  photo: 0,
  widget: 180,
};

export class Wall {
  private ctx: CanvasRenderingContext2D;
  private cam: Camera;
  private gate: SpaceGate;
  private index = new SpatialIndex<Block>();
  private privateCards: LayoutCard[];
  private hover: string | null = null;
  private dragging: { id: string; offCx: number; offCy: number } | null = null;
  private dirty = true;
  private hud: HTMLElement;
  private dpr = 1;

  // fade between spaces (0..1): 0 = fully public visuals, 1 = fully private
  private fade = 0;
  private fadeTarget = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    hud: HTMLElement,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;
    this.hud = hud;
    this.cam = new Camera(canvas, () => {
      this.gate.update();
      this.dirty = true;
    });
    this.gate = new SpaceGate(this.cam, loadSpaceSettings());
    this.privateCards = loadPrivateLayout();

    // "Keep zooming" against the band edge builds commitment toward a
    // space switch; the SpaceGate decides when intent becomes crossing.
    this.cam.onLimitHit = (dir) => {
      this.gate.zoomIntent(dir);
    };

    this.gate.onTransition((mode) => this.onSpaceTransition(mode));
    this.fade = this.gate.mode === 'private' ? 1 : 0;
    this.fadeTarget = this.fade;

    this.rebuildIndex();
    this.attachResize();
    this.attachPointer();
    this.buildHud();

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---- data ----

  private rebuildIndex(): void {
    this.index = new SpatialIndex<Block>();
    // Public cells are authored LARGER in world units so their on-screen
    // size at public zooms matches private cells at zoom 1.
    const scale = publicWorldScale(this.gate.threshold);
    const source: [LayoutCard[], number] =
      this.gate.mode === 'private'
        ? [this.privateCards, 1]
        : [publicLayout(), scale];
    const [cards, unit] = source;
    for (const c of cards) {
      this.index.insert({
        id: c.id, cx: c.cx, cy: c.cy,
        label: c.label, kind: c.kind, wCells: c.wCells, hCells: c.hCells,
        unitW: CELL_W * unit, unitH: CELL_H * unit,
      });
    }
    this.dirty = true;
  }

  // ---- space transitions ----

  private onSpaceTransition(mode: SpaceMode): void {
    this.fadeTarget = mode === 'private' ? 1 : 0;
    // Swap data at the midpoint of the fade.
    window.setTimeout(() => this.rebuildIndex(), 160);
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

  // ---- pointer: hover, drag cards (private), click ----

  private attachPointer(): void {
    const el = this.canvas;

    const cardAt = (cx: number, cy: number): Block | null => {
      for (const b of this.index.inCell(cx, cy)) return b;
      return null;
    };

    const cellOf = (ev: { clientX: number; clientY: number }) => {
      const rect = el.getBoundingClientRect();
      const w = this.cam.screenToWorld(ev.clientX - rect.left, ev.clientY - rect.top);
      return cellAt(w.x, w.y);
    };

    el.addEventListener('pointermove', (e) => {
      // dragging a private card
      if (this.dragging && this.gate.mode === 'private') {
        const c = cellOf(e);
        const cx = c.x - this.dragging.offCx;
        const cy = c.y - this.dragging.offCy;
        this.privateCards = moveCard(this.privateCards, this.dragging.id, cx, cy);
        savePrivateLayout(this.privateCards);
        this.rebuildIndex();
        return;
      }
      if (e.buttons !== 0) return; // panning
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      const id = block?.id ?? null;
      if (id !== this.hover) {
        this.hover = id;
        this.dirty = true;
        el.style.cursor =
          block && this.gate.mode === 'private' ? 'grab' : block ? 'pointer' : 'default';
      }
    });

    el.addEventListener('pointerdown', (e) => {
      if (this.gate.mode !== 'private') return;
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      if (!block) return;
      this.dragging = { id: block.id, offCx: c.x - block.cx, offCy: c.y - block.cy };
      this.cam.locked = true; // freeze pan while dragging a card
      el.setPointerCapture(e.pointerId);
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = null;
      this.cam.locked = false;
      el.releasePointerCapture?.(e.pointerId);
      this.dirty = true;
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);

    el.addEventListener('click', (e: MouseEvent) => {
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      this.updateHud(c.x, c.y, block?.label);
    });

    // Double-click a private card corner region grows it (+1 cell) —
    // simple resize affordance until the corner-handle UI exists.
    el.addEventListener('dblclick', (e) => {
      if (this.gate.mode !== 'private') return;
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      if (!block) return;
      this.privateCards = resizeCard(
        this.privateCards, block.id, block.wCells + 1, block.hCells + 1,
      );
      savePrivateLayout(this.privateCards);
      this.rebuildIndex();
    });
  }

  // ---- HUD ----

  private buildHud(): void {
    const wrap = document.createElement('div');
    wrap.id = 'hud-panel';
    wrap.style.cssText = [
      'position: fixed', 'right: 12px', 'top: 12px', 'z-index: 11',
      'font: 12px/1.7 ui-monospace, monospace', 'color: #8b949e',
      'background: rgba(13,17,23,0.85)', 'border: 1px solid #21262d',
      'border-radius: 8px', 'padding: 10px 12px', 'min-width: 210px',
    ].join(';');
    wrap.innerHTML = `
      <div>space: <b id="hud-mode">public</b></div>
      <div>zoom: <span id="hud-zoom">1.00</span> · handoff: <span id="hud-th">0.90</span></div>
      <label style="display:block;margin-top:6px">
        handoff zoom <span id="hud-thval">0.90</span>
        <input id="hud-thrange" type="range" min="15" max="450" value="90" style="width:100%">
      </label>
      <div style="margin-top:6px;display:flex;gap:6px">
        <button id="hud-pub" style="flex:1">public</button>
        <button id="hud-home" style="flex:1">my home</button>
      </div>
      <div id="hud-hint" style="margin-top:6px;color:#6e7681">keep zooming ~0.7s to switch spaces</div>`;
    document.body.appendChild(wrap);

    const $ = (id: string) => document.getElementById(id) as HTMLElement;
    const range = $('hud-thrange') as HTMLInputElement;
    range.value = String(Math.round(this.gate.threshold * 100));
    $('hud-thval').textContent = this.gate.threshold.toFixed(2);
    $('hud-th').textContent = this.gate.threshold.toFixed(2);
    $('hud-mode').textContent = this.gate.mode;
    if (this.gate.mode === 'private') $('hud-hint').textContent = 'drag cards · dblclick = grow';

    range.addEventListener('input', () => {
      const v = clampThreshold(Number(range.value) / 100);
      $('hud-thval').textContent = v.toFixed(2);
      $('hud-th').textContent = v.toFixed(2);
      this.gate.apply({ ...this.gate.settings_, threshold: v, transition: this.gate.settings_.transition });
      this.rebuildIndex(); // public cell world-size depends on threshold
    });
    $('hud-pub').addEventListener('click', () => this.gate.goTo('public'));
    $('hud-home').addEventListener('click', () => this.gate.goTo('private'));
  }

  private updateHudLive(): void {
    const modeEl = document.getElementById('hud-mode');
    const zoomEl = document.getElementById('hud-zoom');
    if (modeEl) modeEl.textContent = this.gate.mode;
    if (zoomEl) zoomEl.textContent = this.cam.zoom.toFixed(2);
  }

  private updateHud(cx: number, cy: number, label?: string): void {
    this.hud.textContent =
      `cell  (${cx}, ${cy})\n` +
      `card  ${label ?? '—'}\n` +
      `space ${this.gate.mode}`;
  }

  // ---- loop ----

  private loop(): void {
    // decay an abandoned switch
    this.gate.tick();
    // fade animation toward target
    if (Math.abs(this.fadeTarget - this.fade) > 0.001) {
      this.fade += (this.fadeTarget - this.fade) * 0.18;
      this.dirty = true;
    }
    this.updateHudLive();
    if (this.dirty || this.gate.switchProgress > 0) {
      this.draw();
      this.dirty = false;
    }
    requestAnimationFrame(this.loop);
  }

  // ---- rendering ----

  private draw(): void {
    const { ctx, cam, canvas } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);

    const tl = cam.screenToWorld(0, 0);
    const br = cam.screenToWorld(cam.vw, cam.vh);
    const view = { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y };

    this.drawGrid(view);
    this.drawThresholdBand();
    this.drawSwitchMeter();
    this.drawCards(view);
  }

  private drawGrid(view: { x: number; y: number; w: number; h: number }): void {
    const { ctx, cam } = this;
    const { cx0, cy0, cx1, cy1 } = visibleCells(view.x, view.y, view.w, view.h);
    const step = cam.zoom < 0.15 ? 5 : cam.zoom < 0.4 ? 2 : 1;

    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(139, 148, 158, 0.14)';
    for (let cx = Math.ceil(cx0 / step) * step; cx <= cx1; cx += step) {
      const sx = cam.worldToScreen(cx * CELL_W, 0).x;
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, cam.vh); ctx.stroke();
    }
    for (let cy = Math.ceil(cy0 / step) * step; cy <= cy1; cy += step) {
      const sy = cam.worldToScreen(0, cy * CELL_H).y;
      ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(cam.vw, sy); ctx.stroke();
    }
    const o = cam.worldToScreen(0, 0);
    ctx.strokeStyle = 'rgba(88, 166, 255, 0.5)';
    ctx.beginPath();
    ctx.moveTo(o.x - 8, o.y); ctx.lineTo(o.x + 8, o.y);
    ctx.moveTo(o.x, o.y - 8); ctx.lineTo(o.x, o.y + 8);
    ctx.stroke();
  }

  /**
   * Draw a marker line at the world position the threshold corresponds
   * to... actually the threshold is a zoom value, not a world position —
   * instead show a subtle vignette tint keyed by how close zoom is to
   * the threshold (public=cool, private=warm).
   */
  private drawThresholdBand(): void {
    const { ctx, cam } = this;
    const th = this.gate.threshold;
    const t = Math.min(1, Math.max(0, 1 - Math.abs(Math.log(cam.zoom / th)) / 1.2));
    if (t <= 0.01) return;
    const cool = this.fade < 0.5;
    ctx.fillStyle = cool
      ? `rgba(88, 166, 255, ${0.05 * t})`
      : `rgba(255, 190, 110, ${0.05 * t})`;
    ctx.fillRect(0, 0, cam.vw, cam.vh);
  }

  /**
   * Commitment meter: while the user keeps zooming against the band
   * edge, a ring fills around the screen center; releasing zoom before
   * it completes fades it away and bounces the camera back.
   */
  private drawSwitchMeter(): void {
    const p = this.gate.switchProgress;
    if (p <= 0.001) return;
    const { ctx, cam } = this;
    const cx = cam.vw / 2;
    const cy = cam.vh / 2;
    const r = Math.min(cam.vw, cam.vh) * 0.16;

    ctx.save();
    // backing ring
    ctx.strokeStyle = 'rgba(139,148,158,0.25)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // progress arc
    const hue = this.gate.mode === 'public' ? 200 : 35;
    ctx.strokeStyle = `hsl(${hue} 80% 60%)`;
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
    ctx.stroke();

    // label
    ctx.fillStyle = 'rgba(230,237,243,0.9)';
    ctx.font = '12px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `keep zooming → ${this.gate.mode === 'public' ? 'private' : 'public'}`,
      cx, cy - r - 16,
    );
    ctx.restore();
  }

  private drawCards(view: { x: number; y: number; w: number; h: number }): void {
    const { ctx, cam } = this;
    const blocks = this.index.queryRect(view.x - 100, view.y - 100, view.w + 200, view.h + 200);

    for (const b of blocks) {
      // top-left corner of the block in world units
      const wx = b.cx * b.unitW;
      const wy = b.cy * b.unitH;
      const w = b.wCells * b.unitW;
      const h = b.hCells * b.unitH;
      const p = cam.worldToScreen(wx, wy);
      const sw = w * cam.zoom;
      const sh = h * cam.zoom;
      if (p.x + sw < 0 || p.y + sh < 0 || p.x > cam.vw || p.y > cam.vh) continue;

      const hovered = b.id === this.hover;
      const hue = KIND_HUE[b.kind];
      const pad = 3 * cam.zoom;

      // private cards get a warmer, elevated look; public flatter
      const light = this.fade > 0.5 ? 32 : 26;
      ctx.fillStyle = `hsl(${hue} 45% ${hovered ? light + 10 : light}%)`;
      ctx.strokeStyle = hovered
        ? 'rgba(255,255,255,0.9)'
        : `hsl(${hue} 60% 55% / ${this.fade > 0.5 ? 0.9 : 0.7})`;
      ctx.lineWidth = hovered ? 2 : 1;

      ctx.beginPath();
      ctx.roundRect(p.x + pad, p.y + pad, sw - pad * 2, sh - pad * 2, 6 * cam.zoom);
      ctx.fill();
      ctx.stroke();

      if (sw > 56) {
        ctx.fillStyle = 'rgba(230, 237, 243, 0.92)';
        ctx.font = `${Math.max(10, 13 * cam.zoom)}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${b.kind} ${b.wCells}×${b.hCells}`, p.x + sw / 2, p.y + sh / 2);
      }
    }
  }
}
