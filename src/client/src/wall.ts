import { Camera } from './camera';
import { SpatialIndex, cellAt, type Entity } from './spatial';
import { CELL_W, CELL_H } from '../../shared/coords';
import {
  HOME_SIZE, spiralHome, myHome, plateCenter, plateInterior,
  interiorBounds, overviewZoom, enterZoom, type HomeRegion,
} from './world';
import { Planes } from './planes';
import {
  loadPrivateLayout, savePrivateLayout, moveCard, resizeCard,
  type LayoutCard,
} from './layouts';

// One map plane + unbounded home interiors ("bigger on the inside").
// The map shows home plates with live interior previews; zooming into
// your own plate (keep zooming until it overflows) enters the interior,
// where the private grid has no size limit. Zoom out inside until your
// used bounds fit small, and you pop back to the map.

interface Block extends Entity {
  label: string;
  kind: LayoutCard['kind'];
  wCells: number;
  hCells: number;
  homeId: string; // 'map' for public cards, or userId
}

const KIND_HUE: Record<LayoutCard['kind'], number> = {
  news: 210, event: 280, comment: 60, note: 150, photo: 0, widget: 180,
};

export class Wall {
  private ctx: CanvasRenderingContext2D;
  private cam: Camera;
  private homes: HomeRegion[];
  private planes: Planes;
  private index = new SpatialIndex<Block>();
  private privateCards: LayoutCard[];
  private publicCards: LayoutCard[];
  private hover: string | null = null;
  private dragging: { id: string; offCx: number; offCy: number } | null = null;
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
    this.cam = new Camera(canvas, () => {
      this.planes.update();
      this.dirty = true;
    });

    // Demo world (backend replaces in M1).
    this.homes = [
      { userId: 'me', displayName: 'You', size: HOME_SIZE, ...spiralHome(0) },
      { userId: 'alice', displayName: 'Alice', size: HOME_SIZE, ...spiralHome(1) },
      { userId: 'bob', displayName: 'Bob', size: HOME_SIZE, ...spiralHome(2) },
    ];
    this.privateCards = loadPrivateLayout();
    this.publicCards = [
      { id: 'pub-0', kind: 'news', label: 'news', cx: -12, cy: -1, wCells: 2, hCells: 1 },
      { id: 'pub-1', kind: 'event', label: 'event', cx: -12, cy: 1, wCells: 1, hCells: 1 },
      { id: 'pub-2', kind: 'comment', label: 'glhf', cx: -12, cy: 2, wCells: 1, hCells: 1 },
      { id: 'pub-3', kind: 'news', label: 'news', cx: 10, cy: -2, wCells: 2, hCells: 1 },
      { id: 'pub-4', kind: 'comment', label: 'hi', cx: 10, cy: 0, wCells: 1, hCells: 1 },
    ];

    this.planes = new Planes(
      this.cam,
      this.homes,
      (id) => (id === myHome(this.homes).userId ? this.privateCards : []),
      (plane) => {
        this.dirty = true;
        this.hud.textContent = `plane ${plane}`;
      },
    );
    this.cam.onLimitHit = (dir) => this.planes.zoomIntent(dir);

    this.rebuildIndex();
    this.attachResize();
    this.attachPointer();
    this.buildHud();

    // Boot: overview of the map.
    const me = myHome(this.homes);
    this.cam.x = plateCenter(me).x;
    this.cam.y = plateCenter(me).y;
    this.cam.zoom = overviewZoom(this.homes, this.cam);

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---- data ----

  private rebuildIndex(): void {
    this.index = new SpatialIndex<Block>();
    const me = myHome(this.homes).userId;
    for (const c of this.privateCards) {
      this.index.insert({
        id: c.id, cx: c.cx, cy: c.cy, label: c.label, kind: c.kind,
        wCells: c.wCells, hCells: c.hCells, homeId: me,
      });
    }
    for (const c of this.publicCards) {
      this.index.insert({
        id: c.id, cx: c.cx, cy: c.cy, label: c.label, kind: c.kind,
        wCells: c.wCells, hCells: c.hCells, homeId: 'map',
      });
    }
    this.dirty = true;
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

  // ---- pointer ----

  private attachPointer(): void {
    const el = this.canvas;
    const me = () => myHome(this.homes).userId;

    const cellOf = (ev: { clientX: number; clientY: number }) => {
      const rect = el.getBoundingClientRect();
      const w = this.cam.screenToWorld(ev.clientX - rect.left, ev.clientY - rect.top);
      return cellAt(w.x, w.y);
    };
    const cardAt = (cx: number, cy: number): Block | null =>
      this.index.inCell(cx, cy)[0] ?? null;

    el.addEventListener('pointermove', (e) => {
      if (this.dragging) {
        const c = cellOf(e);
        const moved = moveCard(this.privateCards, this.dragging.id, c.x - this.dragging.offCx, c.y - this.dragging.offCy);
        if (moved !== this.privateCards) {
          this.privateCards = moved;
          savePrivateLayout(this.privateCards);
          this.rebuildIndex();
        }
        return;
      }
      if (e.buttons !== 0) return;
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      const id = block?.id ?? null;
      if (id !== this.hover) {
        this.hover = id;
        this.dirty = true;
        el.style.cursor = block?.homeId === me() ? 'grab' : block ? 'pointer' : 'default';
      }
    });

    el.addEventListener('pointerdown', (e) => {
      if (this.planes.current !== 'map' && this.planes.homeId !== me()) return;
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      if (!block) return;
      if (block.homeId !== me()) return;
      this.dragging = { id: block.id, offCx: c.x - block.cx, offCy: c.y - block.cy };
      this.cam.locked = true;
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

    el.addEventListener('dblclick', (e) => {
      if (this.planes.current === 'map') return;
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      if (!block || block.homeId !== me()) return;
      this.privateCards = resizeCard(this.privateCards, block.id, block.wCells + 1, block.hCells + 1);
      savePrivateLayout(this.privateCards);
      this.rebuildIndex();
    });

    el.addEventListener('click', (e) => {
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      this.hud.textContent =
        `${this.planes.current}\ncell (${c.x}, ${c.y}) ` +
        (block ? `· ${block.kind}/${block.homeId}` : '');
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
      <div>plane: <b id="hud-plane">map</b> · zoom <span id="hud-zoom"></span></div>
      <div style="margin-top:6px;display:flex;gap:6px">
        <button id="hud-overview" style="flex:1">map</button>
        <button id="hud-home" style="flex:1">my interior</button>
      </div>
      <div id="hud-hint" style="margin-top:6px;color:#6e7681">
        map: keep zooming into your plate to enter<br>
        interior: keep zooming out to exit<br>
        drag/dlbclick cards in your interior</div>`;
    document.body.appendChild(wrap);

    const $ = (id: string) => document.getElementById(id) as HTMLElement;
    $('hud-overview').addEventListener('click', () => this.planes.flyMap());
    $('hud-home').addEventListener('click', () => this.planes.flyHome(myHome(this.homes)));
  }

  private updateHudLive(): void {
    const planeEl = document.getElementById('hud-plane');
    const zoomEl = document.getElementById('hud-zoom');
    if (planeEl) planeEl.textContent = this.planes.current;
    if (zoomEl) zoomEl.textContent = this.cam.zoom.toFixed(2);
  }

  // ---- loop ----

  private loop(): void {
    this.planes.tick();
    this.updateHudLive();
    if (this.dirty || this.planes.progress > 0) {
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

    if (this.planes.current === 'map') {
      this.drawMap(view);
    } else {
      this.drawInterior(view);
    }
    this.drawSwitchMeter();
  }

  // ---- map plane ----

  private drawMap(view: { x: number; y: number; w: number; h: number }): void {
    const { ctx, cam } = this;
    const me = myHome(this.homes).userId;

    // public cards
    this.drawBlocks(view, 'map');

    // home plates with interior previews
    for (const h of this.homes) {
      const x = h.cx * CELL_W, y = h.cy * CELL_H;
      const w = h.size * CELL_W, hh = h.size * CELL_H;
      const p = cam.worldToScreen(x, y);
      const sw = w * cam.zoom, sh = hh * cam.zoom;
      if (p.x + sw < 0 || p.y + sh < 0 || p.x > cam.vw || p.y > cam.vh) continue;

      const mine = h.userId === me;
      const enterZ = enterZoom(cam, h);
      const armed = mine && cam.zoom > enterZ * 0.75; // approaching enter

      // plate
      ctx.fillStyle = mine ? 'rgba(255,190,110,0.12)' : 'rgba(88,166,255,0.08)';
      ctx.strokeStyle = mine
        ? `rgba(255,190,110,${armed ? 1 : 0.8})`
        : 'rgba(88,166,255,0.55)';
      ctx.lineWidth = armed ? 3 : 1.5;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, sw, sh, 10 * cam.zoom);
      ctx.fill();
      ctx.stroke();

      // interior preview: draw my cards clipped to the plate interior
      const interior = plateInterior(h);
      const ip = cam.worldToScreen(interior.x, interior.y);
      const iw = interior.w * cam.zoom, ih = interior.h * cam.zoom;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(ip.x, ip.y, iw, ih, 6 * cam.zoom);
      ctx.clip();
      if (mine) {
        // mini-render my cards into the window (same index data)
        ctx.translate(ip.x, ip.y);
        const bounds = interiorBounds(this.privateCards);
        const kx = iw / bounds.w, ky = ih / bounds.h;
        const k = Math.min(kx, ky);
        // fit used bounds into the window
        ctx.scale(k, k);
        ctx.translate(-bounds.x * cam.zoom, -bounds.y * cam.zoom);
        this.drawBlocksRaw();
      } else {
        ctx.fillStyle = 'rgba(139,148,158,0.18)';
        ctx.font = `${Math.max(10, 11 * cam.zoom * 2)}px ui-monospace, monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(h.displayName, ip.x + iw / 2, ip.y + ih / 2);
      }
      ctx.restore();

      // label
      ctx.fillStyle = 'rgba(230,237,243,0.9)';
      ctx.font = `${Math.max(11, 12 * cam.zoom * 2)}px ui-monospace, monospace`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText(h.displayName, p.x + 8, p.y + 6);
    }
  }

  /** Draw block rects from the index (used by both planes). */
  private drawBlocks(view: { x: number; y: number; w: number; h: number }, homeId: string): void {
    const blocks = this.index.queryRect(view.x - 100, view.y - 100, view.w + 200, view.h + 200);
    this.renderBlocks(blocks.filter((b) => b.homeId === homeId), false);
  }

  /** Draw all my blocks in interior-card space (already transformed). */
  private drawBlocksRaw(): void {
    // NOT a rect query: queryRect densely scans every cell in the rect,
    // and "everything" is ~2.5e8 cells. Linear filter over the index.
    const me = myHome(this.homes).userId;
    this.renderBlocks(this.index.all().filter((b) => b.homeId === me), true);
  }

  private renderBlocks(
    blocks: Block[],
    interiorSpace: boolean,
  ): void {
    const { ctx, cam } = this;
    const me = myHome(this.homes).userId;
    for (const b of blocks) {
      const wx = b.cx * CELL_W, wy = b.cy * CELL_H;
      const w = b.wCells * CELL_W, h = b.hCells * CELL_H;
      const p = cam.worldToScreen(wx, wy);
      const sw = w * cam.zoom, sh = h * cam.zoom;
      if (!interiorSpace && (p.x + sw < 0 || p.y + sh < 0 || p.x > cam.vw || p.y > cam.vh)) continue;

      const hovered = b.id === this.hover;
      const mine = b.homeId === me;
      const hue = KIND_HUE[b.kind];
      const pad = 3 * (interiorSpace ? cam.zoom : cam.zoom);

      ctx.fillStyle = `hsl(${hue} 45% ${hovered ? 38 : mine ? 32 : 26}%)`;
      ctx.strokeStyle = hovered
        ? 'rgba(255,255,255,0.9)'
        : `hsl(${hue} 60% 55% / ${mine ? 0.9 : 0.7})`;
      ctx.lineWidth = hovered ? 2 : 1;
      ctx.beginPath();
      ctx.roundRect(p.x + pad, p.y + pad, sw - pad * 2, sh - pad * 2, 6 * cam.zoom);
      ctx.fill();
      ctx.stroke();

      if (sw > 56) {
        ctx.fillStyle = 'rgba(230, 237, 243, 0.92)';
        ctx.font = `${Math.max(10, 13 * cam.zoom)}px ui-monospace, monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(b.kind, p.x + sw / 2, p.y + sh / 2);
      }
    }
  }

  // ---- interior plane ----

  private drawInterior(view: { x: number; y: number; w: number; h: number }): void {
    const { ctx, cam } = this;
    // faint boundless grid; step chosen so the line count stays bounded
    // even at max zoom-out (lines scale with viewport/zoom otherwise).
    const step = Math.max(
      cam.zoom < 0.15 ? 5 : cam.zoom < 0.4 ? 2 : 1,
      Math.ceil((view.w / CELL_W) / 160),
      Math.ceil((view.h / CELL_H) / 160),
    );
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(139, 148, 158, 0.10)';
    const startX = Math.floor(view.x / (CELL_W * step)) * CELL_W * step;
    for (let x = startX; x <= view.x + view.w; x += CELL_W * step) {
      const sx = cam.worldToScreen(x, 0).x;
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, cam.vh); ctx.stroke();
    }
    const startY = Math.floor(view.y / (CELL_H * step)) * CELL_H * step;
    for (let y = startY; y <= view.y + view.h; y += CELL_H * step) {
      const sy = cam.worldToScreen(0, y).y;
      ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(cam.vw, sy); ctx.stroke();
    }

    this.drawBlocks(view, myHome(this.homes).userId);
  }

  // ---- switch meter ----

  private drawSwitchMeter(): void {
    const p = this.planes.progress;
    if (p <= 0.001) return;
    const { ctx, cam } = this;
    const cx = cam.vw / 2, cy = cam.vh / 2;
    const r = Math.min(cam.vw, cam.vh) * 0.16;
    const target = this.planes.current === 'map' ? 'interior' : 'map';

    ctx.save();
    ctx.strokeStyle = 'rgba(139,148,158,0.25)';
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = this.planes.current === 'map' ? 'rgba(255,190,110,0.9)' : 'rgba(88,166,255,0.9)';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(230,237,243,0.9)';
    ctx.font = '12px ui-monospace, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`keep zooming → enter ${target}`, cx, cy - r - 16);
    ctx.restore();
  }
}
