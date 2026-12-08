import { Camera } from './camera';
import { SpatialIndex, cellAt, type Entity } from './spatial';
import { CELL_W, CELL_H } from '../../shared/coords';
import {
  HOME_SIZE, spiralHome, homeAt, homeInterior, homeViewZoom, overviewZoom,
  isInsideHome, MARKER_PX, cellScreenSize, myHome, clampToInterior,
  type HomeRegion,
} from './world';
import {
  loadPrivateLayout, savePrivateLayout, moveCard, resizeCard,
  type LayoutCard,
} from './layouts';

// One world, one canvas. Homes are regions INSIDE the public plane;
// zooming is free; the "space" you see is purely where the camera is.

interface Block extends Entity {
  label: string;
  kind: LayoutCard['kind'];
  wCells: number;
  hCells: number;
  homeId: string | null; // null = public card
}

const KIND_HUE: Record<LayoutCard['kind'], number> = {
  news: 210, event: 280, comment: 60, note: 150, photo: 0, widget: 180,
};

export class Wall {
  private ctx: CanvasRenderingContext2D;
  private cam: Camera;
  private homes: HomeRegion[];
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
    this.cam = new Camera(canvas, () => { this.dirty = true; });

    // Demo world: my home + two neighbors. Backend replaces this (M1).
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

    this.rebuildIndex();
    this.attachResize();
    this.attachPointer();
    this.buildHud();

    // Boot view: overview of the neighborhood.
    const me = myHome(this.homes);
    this.cam.x = (me.cx + HOME_SIZE / 2) * CELL_W;
    this.cam.y = (me.cy + HOME_SIZE / 2) * CELL_H;
    this.cam.zoom = overviewZoom(this.homes, this.cam);

    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---- data ----

  private rebuildIndex(): void {
    this.index = new SpatialIndex<Block>();
    for (const c of this.privateCards) this.insert(c, myHome(this.homes).userId);
    for (const c of this.publicCards) this.insert(c, null);
    this.dirty = true;
  }

  private insert(c: LayoutCard, homeId: string | null): void {
    this.index.insert({
      id: c.id, cx: c.cx, cy: c.cy, label: c.label, kind: c.kind,
      wCells: c.wCells, hCells: c.hCells, homeId,
    });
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
          // keep inside my home interior
          const me = myHome(this.homes);
          const card = moved.find((x) => x.id === this.dragging!.id)!;
          const fixed = clampToInterior(card, me);
          this.privateCards = moveCard(moved, card.id, fixed.cx, fixed.cy);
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
        el.style.cursor = block?.homeId === myHome(this.homes).userId ? 'grab'
          : block ? 'pointer' : 'default';
      }
    });

    el.addEventListener('pointerdown', (e) => {
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      if (!block) return;
      if (block.homeId !== myHome(this.homes).userId) return; // only own cards drag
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
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      if (!block || block.homeId !== myHome(this.homes).userId) return;
      this.privateCards = resizeCard(this.privateCards, block.id, block.wCells + 1, block.hCells + 1);
      savePrivateLayout(this.privateCards);
      this.rebuildIndex();
    });

    el.addEventListener('click', (e) => {
      const c = cellOf(e);
      const block = cardAt(c.x, c.y);
      this.hud.textContent =
        `cell  (${c.x}, ${c.y})\n` +
        `card  ${block ? `${block.kind} ${block.homeId ?? 'public'}` : '—'}\n` +
        `zoom  ${this.cam.zoom.toFixed(2)}`;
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
      'border-radius: 8px', 'padding: 10px 12px', 'min-width: 200px',
    ].join(';');
    wrap.innerHTML = `
      <div>one world — zoom freely</div>
      <div style="margin-top:6px;display:flex;gap:6px">
        <button id="hud-overview" style="flex:1">overview</button>
        <button id="hud-home" style="flex:1">my wall</button>
      </div>
      <div id="hud-hint" style="margin-top:6px;color:#6e7681">
        dblclick own card = grow · drag = move</div>`;
    document.body.appendChild(wrap);

    const $ = (id: string) => document.getElementById(id) as HTMLElement;
    $('hud-overview').addEventListener('click', () => {
      this.cam.flyTo(0, 0, overviewZoom(this.homes, this.cam), 500);
    });
    $('hud-home').addEventListener('click', () => {
      const me = myHome(this.homes);
      this.cam.flyTo(
        (me.cx + HOME_SIZE / 2) * CELL_W,
        (me.cy + HOME_SIZE / 2) * CELL_H,
        homeViewZoom(this.cam, me), 500,
      );
    });
  }

  // ---- loop ----

  private loop(): void {
    this.updateHudLive();
    if (this.dirty) {
      this.draw();
      this.dirty = false;
    }
    requestAnimationFrame(this.loop);
  }

  private updateHudLive(): void {
    const el = document.getElementById('hud-context');
    if (el) el.textContent = this.contextLabel();
  }

  private contextLabel(): string {
    const c = this.cam.screenToWorld(this.cam.vw / 2, this.cam.vh / 2);
    const h = homeAt(this.homes, Math.floor(c.x / CELL_W), Math.floor(c.y / CELL_H));
    if (!h) return 'public wall';
    return h.userId === 'me' ? 'my wall (private)' : `${h.displayName}'s home`;
  }

  // ---- rendering ----

  private draw(): void {
    const { ctx, cam, canvas } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);

    const tl = cam.screenToWorld(0, 0);
    const br = cam.screenToWorld(cam.vw, cam.vh);
    const view = { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y };

    const cellPx = cellScreenSize(this.cam);
    const markers = cellPx < MARKER_PX;

    this.drawHomes(view, markers);
    if (!markers) this.drawGrid();
    this.drawCards(view, markers);
    this.drawContextBadge();
  }

  private drawHomes(view: { x: number; y: number; w: number; h: number }, markers: boolean): void {
    const { ctx, cam } = this;
    const me = myHome(this.homes);
    for (const h of this.homes) {
      const x = h.cx * CELL_W, y = h.cy * CELL_H;
      const w = h.size * CELL_W, hh = h.size * CELL_H;
      const p = cam.worldToScreen(x, y);
      const sw = w * cam.zoom, sh = hh * cam.zoom;
      if (p.x + sw < 0 || p.y + sh < 0 || p.x > cam.vw || p.y > cam.vh) continue;

      const mine = h.userId === me.userId;
      const inside = isInsideHome(cam, h);

      if (markers) {
        // far LOD: dot + name
        const r = Math.max(3, 5 * cam.zoom * 4);
        ctx.fillStyle = mine ? 'rgba(255,190,110,0.95)' : 'rgba(88,166,255,0.8)';
        ctx.beginPath();
        ctx.arc(p.x + sw / 2, p.y + sh / 2, r, 0, Math.PI * 2);
        ctx.fill();
        if (cam.zoom > 0.08) {
          ctx.fillStyle = 'rgba(230,237,243,0.85)';
          ctx.font = '11px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(h.displayName, p.x + sw / 2, p.y + sh / 2 + r + 10);
        }
        continue;
      }

      // home plate + porch ring
      const interior = homeInterior(h);
      const ip = cam.worldToScreen(interior.x, interior.y);
      const isw = interior.w * cam.zoom, ish = interior.h * cam.zoom;

      ctx.fillStyle = mine ? 'rgba(255,190,110,0.10)' : 'rgba(88,166,255,0.07)';
      ctx.strokeStyle = mine ? 'rgba(255,190,110,0.85)' : 'rgba(88,166,255,0.55)';
      ctx.lineWidth = inside && mine ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, sw, sh, 10 * cam.zoom);
      ctx.fill();
      ctx.stroke();

      // porch margin hatch (the 1-cell ring)
      ctx.strokeStyle = 'rgba(139,148,158,0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(ip.x, ip.y, isw, ish);
      ctx.setLineDash([]);

      // name label
      ctx.fillStyle = 'rgba(230,237,243,0.9)';
      ctx.font = `${Math.max(11, 12 * cam.zoom * 2)}px ui-monospace, monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(h.displayName, p.x + 8, p.y + 6);
    }
  }

  private drawGrid(): void {
    const { ctx, cam } = this;
    const step = cam.zoom < 0.15 ? 5 : cam.zoom < 0.4 ? 2 : 1;
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(139, 148, 158, 0.10)';

    const tl = cam.screenToWorld(0, 0);
    const br = cam.screenToWorld(cam.vw, cam.vh);
    const view = { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y };

    const startX = Math.floor(view.x / (CELL_W * step)) * CELL_W * step;
    const endX = view.x + view.w;
    for (let x = startX; x <= endX; x += CELL_W * step) {
      const sx = cam.worldToScreen(x, 0).x;
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, cam.vh); ctx.stroke();
    }
    const startY = Math.floor(view.y / (CELL_H * step)) * CELL_H * step;
    const endY = view.y + view.h;
    for (let y = startY; y <= endY; y += CELL_H * step) {
      const sy = cam.worldToScreen(0, y).y;
      ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(cam.vw, sy); ctx.stroke();
    }
  }

  private drawCards(view: { x: number; y: number; w: number; h: number }, markers: boolean): void {
    const { ctx, cam } = this;
    const me = myHome(this.homes);
    const blocks = this.index.queryRect(view.x - 100, view.y - 100, view.w + 200, view.h + 200);

    for (const b of blocks) {
      const wx = b.cx * CELL_W, wy = b.cy * CELL_H;
      const w = b.wCells * CELL_W, h = b.hCells * CELL_H;
      const p = cam.worldToScreen(wx, wy);
      const sw = w * cam.zoom, sh = h * cam.zoom;
      if (p.x + sw < 0 || p.y + sh < 0 || p.x > cam.vw || p.y > cam.vh) continue;

      if (markers) {
        // far LOD: tiny dot
        ctx.fillStyle = `hsl(${KIND_HUE[b.kind]} 60% 55% / 0.8)`;
        ctx.beginPath();
        ctx.arc(p.x + sw / 2, p.y + sh / 2, 2.5, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      const hovered = b.id === this.hover;
      const mine = b.homeId === me.userId;
      const hue = KIND_HUE[b.kind];
      const pad = 3 * cam.zoom;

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
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${b.kind} ${b.homeId ?? 'public'}`, p.x + sw / 2, p.y + sh / 2);
      }
    }
  }

  private drawContextBadge(): void {
    const { ctx, cam } = this;
    ctx.save();
    ctx.fillStyle = 'rgba(13,17,23,0.75)';
    ctx.strokeStyle = 'rgba(139,148,158,0.3)';
    ctx.lineWidth = 1;
    const label = this.contextLabel();
    ctx.font = '12px ui-monospace, monospace';
    const w = ctx.measureText(label).width + 20;
    ctx.beginPath();
    ctx.roundRect(cam.vw / 2 - w / 2, 14, w, 26, 13);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(230,237,243,0.92)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cam.vw / 2, 27);
    ctx.restore();
  }
}
