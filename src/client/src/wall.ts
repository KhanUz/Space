import { Camera } from './camera';
import { SpatialIndex, cellAt, type Entity } from './spatial';
import { CELL_W, CELL_H } from '../../shared/coords';
import { Spaces } from './spaces';
import {
  publicLayout, loadPrivateLayout, savePrivateLayout, moveCard, resizeCard,
  type LayoutCard,
} from './layouts';

// Two separate walls on one canvas: a public wall with an admin-set
// layout, and a private wall the user edits. Spaces decides which one is
// shown (see spaces.ts); this class draws and edits the active one.

/** A layout card as drawn on the canvas. */
interface Block extends Entity {
  label: string;
  kind: LayoutCard['kind'];
  wCells: number;
  hCells: number;
}

/** Largest card span in cells; keep in step with resizeCard(). */
const MAX_SPAN_X = 4;
const MAX_SPAN_Y = 3;

const KIND_HUE: Record<LayoutCard['kind'], number> = {
  news: 210, event: 280, comment: 60, note: 150, photo: 0, widget: 180,
};

/** Dark fade over the cut to another space, so the switch is not abrupt (ms). */
const FADE_MS = 260;

export class Wall {
  private ctx: CanvasRenderingContext2D;
  private cam: Camera;
  private spaces: Spaces;
  private index = new SpatialIndex<Block>();
  /** Same cards as the index, for hit tests that span more than one cell. */
  private blocks: Block[] = [];
  private privateCards: LayoutCard[];
  private hover: string | null = null;
  private dragging: { id: string; offCx: number; offCy: number } | null = null;
  private dirty = true;
  private fade = 0;
  private lastFrame = 0;
  private lastProgress = 0;
  private dpr = 1;

  constructor(
    private canvas: HTMLCanvasElement,
    private hud: HTMLElement,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;
    this.hud = hud;
    this.cam = new Camera(canvas, () => {
      this.dirty = true;
    });
    this.spaces = new Spaces(this.cam, () => this.onSpaceChange());
    this.cam.onUserZoom = (dir) => this.spaces.userZoom(dir);
    this.privateCards = loadPrivateLayout();

    this.rebuildIndex();
    this.attachResize();
    this.attachPointer();
    this.buildHud();

    this.lastFrame = performance.now();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---- data ----

  private rebuildIndex(): void {
    const cards =
      this.spaces.current === 'private' ? this.privateCards : publicLayout();
    this.index = new SpatialIndex<Block>();
    this.blocks = cards.map((c) => ({
      id: c.id, cx: c.cx, cy: c.cy, label: c.label, kind: c.kind,
      wCells: c.wCells, hCells: c.hCells,
    }));
    for (const b of this.blocks) this.index.insert(b);
    this.dirty = true;
  }

  private onSpaceChange(): void {
    this.dragging = null;
    this.cam.locked = false;
    this.hover = null;
    this.canvas.style.cursor = 'default';
    this.fade = 1;
    this.rebuildIndex();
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

  // ---- pointer: hover, and drag or grow cards in the private wall ----

  private attachPointer(): void {
    const el = this.canvas;

    const cellOf = (ev: { clientX: number; clientY: number }) => {
      const rect = el.getBoundingClientRect();
      const w = this.cam.screenToWorld(ev.clientX - rect.left, ev.clientY - rect.top);
      return cellAt(w.x, w.y);
    };
    const blockAt = (c: { x: number; y: number }): Block | null =>
      this.blocks.find(
        (b) =>
          c.x >= b.cx && c.x < b.cx + b.wCells &&
          c.y >= b.cy && c.y < b.cy + b.hCells,
      ) ?? null;

    el.addEventListener('pointermove', (e) => {
      if (this.dragging) {
        const c = cellOf(e);
        const next = moveCard(
          this.privateCards, this.dragging.id,
          c.x - this.dragging.offCx, c.y - this.dragging.offCy,
        );
        if (next !== this.privateCards) {
          this.privateCards = next;
          savePrivateLayout(next);
          this.rebuildIndex();
        }
        return;
      }
      if (e.buttons !== 0) return; // panning
      const block = blockAt(cellOf(e));
      const id = block?.id ?? null;
      if (id !== this.hover) {
        this.hover = id;
        this.dirty = true;
        el.style.cursor = block
          ? (this.spaces.current === 'private' ? 'grab' : 'pointer')
          : 'default';
      }
    });

    el.addEventListener('pointerdown', (e) => {
      if (this.spaces.current !== 'private' || e.button !== 0) return;
      const c = cellOf(e);
      const block = blockAt(c);
      if (!block) return;
      this.dragging = { id: block.id, offCx: c.x - block.cx, offCy: c.y - block.cy };
      this.cam.locked = true; // the card moves, not the camera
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

    // Double-click grows a card by one cell each way.
    el.addEventListener('dblclick', (e) => {
      if (this.spaces.current !== 'private') return;
      const block = blockAt(cellOf(e));
      if (!block) return;
      this.privateCards = resizeCard(
        this.privateCards, block.id, block.wCells + 1, block.hCells + 1,
      );
      savePrivateLayout(this.privateCards);
      this.rebuildIndex();
    });

    el.addEventListener('click', (e) => {
      const c = cellOf(e);
      const block = blockAt(c);
      this.hud.textContent =
        `${this.spaces.current} wall\ncell (${c.x}, ${c.y})\n` +
        (block ? `${block.label} ${block.wCells}x${block.hCells}` : 'empty');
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
      'border-radius: 8px', 'padding: 10px 12px', 'min-width: 230px',
    ].join(';');

    const slider = (id: string, label: string, min: number, max: number, step: number) => `
      <label style="display:block;margin-top:4px">${label} <span id="${id}-value"></span>
        <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" style="width:100%">
      </label>`;

    wrap.innerHTML = `
      <div>space: <b id="hud-space">public</b> · zoom <span id="hud-zoom"></span></div>
      <div id="hud-exit" style="color:#6e7681"></div>
      <div style="margin-top:6px;display:flex;gap:6px">
        <button id="hud-public" style="flex:1">public</button>
        <button id="hud-private" style="flex:1">my wall</button>
      </div>
      <div style="margin-top:8px;border-top:1px solid #21262d;padding-top:6px">
        <b>switch thresholds</b>
      </div>
      ${slider('hud-out', 'my wall → public at zoom ≤', 6, 70, 1)}
      ${slider('hud-in', 'public → my wall at zoom ≥', 130, 750, 1)}
      <div style="margin-top:6px">confirm the switch:
        <span style="display:inline-flex;gap:6px">
          <button id="hud-bounce">bounce</button>
          <button id="hud-hold">hold</button>
        </span>
      </div>
      <div id="hud-row-repeat">${slider('hud-repeat', 'hit the limit again within', 300, 4000, 100)}</div>
      <div id="hud-row-commit">${slider('hud-commit', 'keep zooming for', 80, 1000, 10)}</div>
      <div id="hud-hint" style="margin-top:6px;color:#6e7681"></div>`;
    document.body.appendChild(wrap);

    const $ = (id: string) => document.getElementById(id) as HTMLElement;
    const bind = (
      id: string,
      key: 'privateExitZoom' | 'publicExitZoom' | 'commitMs' | 'repeatMs',
      scale: number,
      format: (v: number) => string,
    ) => {
      const input = $(id) as HTMLInputElement;
      const label = $(`${id}-value`);
      const show = (v: number) => {
        input.value = String(Math.round(v * scale));
        label.textContent = format(v);
      };
      show(this.spaces.settings[key]);
      input.addEventListener('input', () => {
        this.spaces.apply({ [key]: Number(input.value) / scale });
        show(this.spaces.settings[key]);
      });
    };
    bind('hud-out', 'privateExitZoom', 100, (v) => v.toFixed(2));
    bind('hud-in', 'publicExitZoom', 100, (v) => v.toFixed(2));
    bind('hud-repeat', 'repeatMs', 1, (v) => `${Math.round(v)} ms`);
    bind('hud-commit', 'commitMs', 1, (v) => `${Math.round(v)} ms`);

    // Show the timing slider and hint of the active confirmation style.
    const showConfirm = () => {
      const bounce = this.spaces.settings.confirm === 'bounce';
      $('hud-row-repeat').hidden = !bounce;
      $('hud-row-commit').hidden = bounce;
      $('hud-bounce').style.fontWeight = bounce ? '700' : '400';
      $('hud-hold').style.fontWeight = bounce ? '400' : '700';
      $('hud-hint').textContent = bounce
        ? 'zooming into the limit bounces back; hit it twice to switch'
        : 'zoom past the threshold and keep zooming to switch';
    };
    $('hud-bounce').addEventListener('click', () => {
      this.spaces.apply({ confirm: 'bounce' });
      showConfirm();
    });
    $('hud-hold').addEventListener('click', () => {
      this.spaces.apply({ confirm: 'hold' });
      showConfirm();
    });
    showConfirm();

    $('hud-public').addEventListener('click', () => this.spaces.goTo('public'));
    $('hud-private').addEventListener('click', () => this.spaces.goTo('private'));
  }

  private updateHudLive(): void {
    const setText = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== text) el.textContent = text;
    };
    const s = this.spaces;
    setText('hud-space', s.current);
    setText('hud-zoom', this.cam.zoom.toFixed(2));
    const exit = s.exitZoom().toFixed(2);
    if (s.settings.confirm === 'bounce') {
      setText('hud-exit', s.current === 'private'
        ? `limit: zoom ≤ ${exit}`
        : `limit: zoom ≥ ${exit}`);
    } else {
      setText('hud-exit', s.current === 'private'
        ? `switches to public below ${exit}`
        : `switches to my wall above ${exit}`);
    }
  }

  // ---- loop ----

  private loop(now: number): void {
    const dt = Math.min(100, now - this.lastFrame);
    this.lastFrame = now;

    this.spaces.tick();
    if (this.spaces.progress !== this.lastProgress) {
      this.lastProgress = this.spaces.progress;
      this.dirty = true; // also clears the ring when a switch is cancelled
    }
    if (this.fade > 0) {
      this.fade = Math.max(0, this.fade - dt / FADE_MS);
      this.dirty = true;
    }

    this.updateHudLive();
    if (this.dirty) {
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

    this.drawTint();
    this.drawGrid();
    this.drawCards();
    this.drawSwitchRing();
    if (this.fade > 0) {
      ctx.fillStyle = `rgba(13, 17, 23, ${this.fade})`;
      ctx.fillRect(0, 0, cam.vw, cam.vh);
    }
  }

  /** The public wall reads cool; the private wall reads warm. */
  private drawTint(): void {
    const { ctx, cam } = this;
    ctx.fillStyle = this.spaces.current === 'private'
      ? 'rgba(255, 190, 110, 0.035)'
      : 'rgba(88, 166, 255, 0.035)';
    ctx.fillRect(0, 0, cam.vw, cam.vh);
  }

  /**
   * Grid with a fixed spacing on screen: one cell at normal scale,
   * whatever the zoom. It scrolls with the wall, so it lines up with the
   * cells at normal scale (zoom 1) and not at other zooms.
   */
  private drawGrid(): void {
    const { ctx, cam } = this;
    // Screen position of the world origin, wrapped to one grid step. The
    // JS % keeps the sign of its left operand, so wrap twice for >= 0.
    const ox = (((cam.vw / 2 - cam.x * cam.zoom) % CELL_W) + CELL_W) % CELL_W;
    const oy = (((cam.vh / 2 - cam.y * cam.zoom) % CELL_H) + CELL_H) % CELL_H;

    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(139, 148, 158, 0.10)';
    ctx.beginPath();
    for (let x = ox; x <= cam.vw; x += CELL_W) {
      const sx = Math.round(x) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, cam.vh);
    }
    for (let y = oy; y <= cam.vh; y += CELL_H) {
      const sy = Math.round(y) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(cam.vw, sy);
    }
    ctx.stroke();
  }

  private drawCards(): void {
    const { ctx, cam } = this;
    const privateWall = this.spaces.current === 'private';
    const tl = cam.screenToWorld(0, 0);
    const br = cam.screenToWorld(cam.vw, cam.vh);
    // The index keys a card by its top-left cell, so look one full card
    // span beyond the viewport.
    const padX = MAX_SPAN_X * CELL_W;
    const padY = MAX_SPAN_Y * CELL_H;
    const visible = this.index.queryRect(
      tl.x - padX, tl.y - padY,
      br.x - tl.x + padX * 2, br.y - tl.y + padY * 2,
    );

    for (const b of visible) {
      const p = cam.worldToScreen(b.cx * CELL_W, b.cy * CELL_H);
      const sw = b.wCells * CELL_W * cam.zoom;
      const sh = b.hCells * CELL_H * cam.zoom;
      if (sw < 1 || sh < 1) continue;
      if (p.x + sw < 0 || p.y + sh < 0 || p.x > cam.vw || p.y > cam.vh) continue;

      const hovered = b.id === this.hover;
      const hue = KIND_HUE[b.kind];
      const pad = Math.min(3 * cam.zoom, sw / 6, sh / 6);

      ctx.fillStyle = `hsl(${hue} 45% ${hovered ? 42 : privateWall ? 33 : 26}%)`;
      ctx.strokeStyle = hovered
        ? 'rgba(255,255,255,0.9)'
        : `hsl(${hue} 60% 55% / ${privateWall ? 0.9 : 0.7})`;
      ctx.lineWidth = hovered ? 2 : 1;
      ctx.beginPath();
      ctx.roundRect(
        p.x + pad, p.y + pad, sw - pad * 2, sh - pad * 2,
        Math.min(6 * cam.zoom, sw / 4, sh / 4),
      );
      ctx.fill();
      ctx.stroke();

      if (sw > 56 && sh > 18) {
        const span = b.wCells * b.hCells > 1 ? ` ${b.wCells}×${b.hCells}` : '';
        ctx.fillStyle = 'rgba(230, 237, 243, 0.92)';
        ctx.font = `${Math.max(10, 13 * cam.zoom)}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${b.label}${span}`, p.x + sw / 2, p.y + sh / 2);
      }
    }
  }

  /** Ring that fills while the user keeps zooming towards a switch. */
  private drawSwitchRing(): void {
    const p = this.spaces.progress;
    if (p <= 0) return;
    const { ctx, cam } = this;
    const cx = cam.vw / 2;
    const cy = cam.vh / 2;
    const r = Math.min(cam.vw, cam.vh) * 0.16;
    const toPrivate = this.spaces.current === 'public';

    ctx.save();
    ctx.strokeStyle = 'rgba(139,148,158,0.25)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = toPrivate ? 'rgba(255,190,110,0.9)' : 'rgba(88,166,255,0.9)';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(230,237,243,0.9)';
    ctx.font = '12px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`keep zooming → ${toPrivate ? 'my wall' : 'public'}`, cx, cy - r - 16);
    ctx.restore();
  }
}
