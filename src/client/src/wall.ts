import { Camera, isControl } from './camera';
import { SpatialIndex, cellAt, type Entity } from './spatial';
import { CELL_W, CELL_H, MAX_CARD_W, MAX_CARD_H } from '../../shared/coords';
import { Spaces } from './spaces';
import {
  publicLayout, loadPrivateLayout, savePrivateLayout, moveCard, resizeCard,
  type LayoutCard,
} from './layouts';
import {
  rectBetween, resizeRect, rectLabel, singleCell, placeHtml, touchesCard, type CellRect,
} from './selection';
import { cardClassName, cardMarkup } from './templates';
import { sanitizeHtml } from './sanitize';

// Two separate walls on one canvas: a public wall with an admin-set
// layout, and a private wall the user edits. Spaces decides which one is
// shown (see spaces.ts); this class draws and edits the active one.
//
// The wall itself (tint, grid, switch ring) is drawn with Canvas 2D, and
// each card is an HTML element. Chrome 157+ draws those elements into the
// canvas (the native path). Other browsers show the same elements in a
// layer above the canvas (the overlay path).

/** Chrome 157+ can draw HTML elements into a canvas. */
export const HIC_NATIVE = 'drawElementImage' in CanvasRenderingContext2D.prototype;

/** How cards are put on screen; see the top of the file. */
export type RenderPath = 'native' | 'overlay';

/**
 * What a drag on the wall does in the private wall: 'move' pans the wall
 * or drags a card, 'select' draws a rectangle of cells.
 */
export type Tool = 'move' | 'select';

/** A card of the active layout, as placed on the wall. */
interface Block extends Entity {
  card: LayoutCard;
}

/** The HTML element of a card, and what it was last given. */
interface CardElement {
  el: HTMLElement;
  markup: string;
  className: string;
  /** Top-left corner in world units, and size in pixels at normal scale. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Overlay path: whether the element is hidden because it is off screen. */
  offscreen: boolean;
  /** Canvas path: whether the element takes clicks, which is only while it is drawn. */
  drawn: boolean;
}

/** Largest card span in cells; keep in step with resizeCard(). */
const MAX_SPAN_X = MAX_CARD_W;
const MAX_SPAN_Y = MAX_CARD_H;

/** Dark fade over the cut to another space, so the switch is not abrupt (ms). */
const FADE_MS = 260;

export class Wall {
  private ctx: CanvasRenderingContext2D;
  private cam: Camera;
  private spaces: Spaces;
  private stage: HTMLElement;
  private overlay: HTMLElement;
  private index = new SpatialIndex<Block>();
  /** Same cards as the index, for hit tests that span more than one cell. */
  private blocks: Block[] = [];
  /** One HTML element per card of the active wall. */
  private elements = new Map<string, CardElement>();
  private path: RenderPath;
  private privateCards: LayoutCard[];
  private hover: string | null = null;
  private dragging: { id: string; offCx: number; offCy: number } | null = null;
  private tool: Tool = 'move';
  /** The cells chosen on the private wall: where "put HTML" puts it. */
  private selection: CellRect | null = null;
  /** A selection being dragged out: the cell where the drag began, and its pointer. */
  private marquee: { pointerId: number; anchor: { x: number; y: number } } | null = null;
  private moveButton!: HTMLButtonElement;
  private selectButton!: HTMLButtonElement;
  private htmlInput!: HTMLTextAreaElement;
  private putButton!: HTMLButtonElement;
  private colsInput!: HTMLInputElement;
  private rowsInput!: HTMLInputElement;
  private dirty = true;
  private fade = 0;
  private lastFrame = 0;
  private lastProgress = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private hud: HTMLElement,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;
    this.hud = hud;
    this.stage = document.getElementById('stage') as HTMLElement;
    this.overlay = document.getElementById('wall-overlay') as HTMLElement;
    this.path = HIC_NATIVE ? 'native' : 'overlay';
    this.stage.classList.toggle('hic-native', this.path === 'native');

    // Input is taken on the stage, which contains the canvas and the card
    // layer, so cards behave the same on both paths.
    this.cam = new Camera(canvas, () => {
      this.dirty = true;
    }, this.stage);
    this.spaces = new Spaces(this.cam, () => this.onSpaceChange());
    this.cam.onUserZoom = (dir) => this.spaces.userZoom(dir);
    this.privateCards = loadPrivateLayout();

    // Native path: the browser calls this when the canvas should repaint.
    if (HIC_NATIVE) canvas.onpaint = () => this.draw();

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
    this.blocks = cards.map((card) => ({
      id: card.id, cx: card.cx, cy: card.cy, card,
    }));
    this.index = new SpatialIndex<Block>();
    for (const b of this.blocks) this.index.insert(b);
    this.syncCardElements();
    this.dirty = true;
  }

  /** Where card elements live on the current path: inside the canvas, or in the layer above it. */
  private cardHost(): HTMLElement {
    return this.path === 'native' ? this.canvas : this.overlay;
  }

  /** Keep one element per card, sized to the card and showing its current content. */
  private syncCardElements(): void {
    const live = new Set<string>();
    for (const { card } of this.blocks) {
      live.add(card.id);
      const markup = cardMarkup(card);
      const className = cardClassName(card);
      let entry = this.elements.get(card.id);
      if (!entry) {
        const el = document.createElement('div');
        // Chrome draws only children of the canvas that carry this.
        el.setAttribute('drawable', '');
        el.className = className;
        el.innerHTML = markup;
        this.cardHost().append(el);
        entry = { el, markup, className, x: 0, y: 0, w: 0, h: 0, offscreen: false, drawn: false };
        this.elements.set(card.id, entry);
      }
      if (entry.markup !== markup) {
        entry.el.innerHTML = markup;
        entry.markup = markup;
      }
      if (entry.className !== className) {
        entry.el.className = className;
        entry.className = className;
      }
      entry.x = card.cx * CELL_W;
      entry.y = card.cy * CELL_H;
      const w = card.wCells * CELL_W;
      const h = card.hCells * CELL_H;
      if (entry.w !== w || entry.h !== h) {
        entry.el.style.width = `${w}px`;
        entry.el.style.height = `${h}px`;
        entry.w = w;
        entry.h = h;
      }
    }
    for (const [id, entry] of this.elements) {
      if (live.has(id)) continue;
      entry.el.remove();
      this.elements.delete(id);
    }
  }

  private onSpaceChange(): void {
    this.dragging = null;
    // A selection of the wall just left says nothing about the wall shown now.
    this.marquee = null;
    this.setSelection(null);
    this.cam.locked = false;
    this.setHover(null);
    this.stage.style.cursor = 'default';
    this.fade = 1;
    this.rebuildIndex();
    this.updateHtmlBox();
  }

  /** Switch how cards are put on screen. The card elements move between the canvas and the layer. */
  private setRenderPath(path: RenderPath): void {
    if (path === this.path) return;
    this.path = path;
    this.stage.classList.toggle('hic-native', path === 'native');
    const host = this.cardHost();
    for (const entry of this.elements.values()) {
      entry.el.classList.remove('is-offscreen');
      entry.offscreen = false;
      // Whether a card takes clicks is decided again on the path it enters.
      entry.el.classList.remove('is-drawn');
      entry.drawn = false;
      entry.el.style.transform = '';
      host.append(entry.el);
    }
    this.overlay.style.opacity = '1';
    this.dirty = true;
  }

  // ---- sizing ----

  private attachResize(): void {
    // The bitmap stays 1:1 with CSS pixels. Chrome lays out the canvas's
    // children at the bitmap size, so a sharper bitmap would change how
    // cards wrap their text (PLAN.md 4.3).
    const fit = () => {
      const rect = this.canvas.getBoundingClientRect();
      this.canvas.width = Math.max(1, Math.round(rect.width));
      this.canvas.height = Math.max(1, Math.round(rect.height));
      this.dirty = true;
    };
    new ResizeObserver(fit).observe(this.canvas);
    fit();
  }

  // ---- pointer: hover, and drag or grow cards in the private wall ----

  private attachPointer(): void {
    const stage = this.stage;

    const cellOf = (ev: { clientX: number; clientY: number }) => {
      const rect = this.canvas.getBoundingClientRect();
      const w = this.cam.screenToWorld(ev.clientX - rect.left, ev.clientY - rect.top);
      return cellAt(w.x, w.y);
    };
    const blockAt = (c: { x: number; y: number }): Block | null =>
      this.blocks.find(
        (b) =>
          c.x >= b.card.cx && c.x < b.card.cx + b.card.wCells &&
          c.y >= b.card.cy && c.y < b.card.cy + b.card.hCells,
      ) ?? null;

    stage.addEventListener('pointermove', (e) => {
      if (this.marquee?.pointerId === e.pointerId) {
        this.setSelection(rectBetween(this.marquee.anchor, cellOf(e)));
        return;
      }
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
      this.setHover(block?.card.id ?? null);
      stage.style.cursor = this.tool === 'select'
        ? (block ? 'cell' : 'crosshair')
        : block
          ? (this.spaces.current === 'private' ? 'grab' : 'pointer')
          : 'default';
    });

    // Where the pointer went down. A press that then moved is a pan, a
    // card drag or a selection, and must not also count as a click on a cell.
    let downAt: { x: number; y: number } | null = null;

    stage.addEventListener('pointerdown', (e) => {
      downAt = { x: e.clientX, y: e.clientY };
      // A press on a control inside a card is left to the control.
      if (this.spaces.current !== 'private' || e.button !== 0 || isControl(e.target)) return;
      if (this.tool === 'select') {
        // The camera does not pan while the select tool is on.
        this.marquee = { pointerId: e.pointerId, anchor: cellOf(e) };
        stage.setPointerCapture(e.pointerId);
        return;
      }
      const c = cellOf(e);
      const block = blockAt(c);
      if (!block) return;
      const { card } = block;
      this.dragging = { id: card.id, offCx: c.x - card.cx, offCy: c.y - card.cy };
      this.cam.locked = true; // the card moves, not the camera
      stage.setPointerCapture(e.pointerId);
    });

    const endMarquee = (e: PointerEvent) => {
      if (this.marquee?.pointerId !== e.pointerId) return;
      this.marquee = null;
      stage.releasePointerCapture?.(e.pointerId);
      this.updateHtmlBox();
    };
    stage.addEventListener('pointerup', endMarquee);
    stage.addEventListener('pointercancel', endMarquee);
    // A second finger turns the drag into a pinch, which ends the selection.
    stage.addEventListener('touchstart', (e) => {
      if (e.touches.length > 1 && this.marquee) {
        const { pointerId } = this.marquee;
        this.marquee = null;
        stage.releasePointerCapture?.(pointerId);
      }
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = null;
      this.cam.locked = false;
      stage.releasePointerCapture?.(e.pointerId);
      this.dirty = true;
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);

    // Double-click grows a card by one cell each way.
    stage.addEventListener('dblclick', (e) => {
      if (this.spaces.current !== 'private') return;
      const block = blockAt(cellOf(e));
      if (!block) return;
      const { card } = block;
      this.privateCards = resizeCard(
        this.privateCards, card.id, card.wCells + 1, card.hCells + 1,
      );
      savePrivateLayout(this.privateCards);
      this.rebuildIndex();
    });

    stage.addEventListener('click', (e) => {
      const moved = downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4;
      downAt = null;
      if (moved) return;
      const c = cellOf(e);
      this.setSelection(singleCell(c.x, c.y));
      const card = blockAt(c)?.card;
      this.hud.textContent =
        `${this.spaces.current} wall\ncell (${c.x}, ${c.y})\n` +
        (card ? `${card.label} ${card.wCells}x${card.hCells}` : 'empty');
      this.updateHtmlBox();
    });

    // Escape drops the selection.
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && e.target !== this.htmlInput) this.setSelection(null);
    });
  }

  /** Choose the cells the HTML goes into; null for none. */
  private setSelection(rect: CellRect | null): void {
    const same = rect && this.selection &&
      rect.x === this.selection.x && rect.y === this.selection.y &&
      rect.w === this.selection.w && rect.h === this.selection.h;
    if (same) return;
    this.selection = rect;
    this.showReadout();
    this.updateHtmlBox();
    this.dirty = true;
  }

  /** Switch between dragging and selecting in the private wall. A selection being drawn is dropped. */
  private setTool(tool: Tool): void {
    if (tool === this.tool) return;
    this.tool = tool;
    this.marquee = null;
    // The select tool owns drags on empty cells, so the camera stays still.
    this.cam.panEnabled = tool === 'move';
    this.moveButton.style.fontWeight = tool === 'move' ? '700' : '400';
    this.selectButton.style.fontWeight = tool === 'select' ? '700' : '400';
    this.updateHtmlBox();
  }

  /** Highlight the card under the pointer, on whichever path it is shown. */
  private setHover(id: string | null): void {
    if (id === this.hover) return;
    this.elements.get(this.hover ?? '')?.el.classList.remove('is-hover');
    this.elements.get(id ?? '')?.el.classList.add('is-hover');
    this.hover = id;
    this.dirty = true;
  }

  // ---- HUD ----

  private buildHud(): void {
    const wrap = document.createElement('div');
    wrap.id = 'hud-panel';
    wrap.style.cssText = [
      'position: fixed', 'right: 12px', 'top: 12px', 'z-index: 11',
      'font: 12px/1.7 ui-monospace, monospace', 'color: #8b949e',
      // Opaque, so the cards under the panel do not show through its text.
      'background: #0d1117', 'border: 1px solid #21262d',
      'border-radius: 8px', 'padding: 10px 12px', 'box-sizing: border-box',
      'width: 300px', 'max-height: calc(100vh - 24px)', 'overflow-y: auto',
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
      <div id="hud-hint" style="margin-top:6px;color:#6e7681"></div>
      <div style="margin-top:8px;border-top:1px solid #21262d;padding-top:6px">
        cards drawn:
        <span style="display:inline-flex;gap:6px">
          <button id="hud-native">into canvas</button>
          <button id="hud-overlay">as a layer</button>
        </span>
        <div id="hud-path-note" style="color:#6e7681"></div>
      </div>
      <div style="margin-top:8px;border-top:1px solid #21262d;padding-top:6px">
        <b>put HTML in a selection</b> <span id="hud-target" style="color:#6e7681"></span>
        <div style="display:flex;align-items:center;gap:6px;margin-top:4px">
          tool:
          <button id="hud-move" style="flex:1" title="Drag to pan the wall or move a card">move</button>
          <button id="hud-select" style="flex:1" title="Drag over cells to select them">select</button>
        </div>
        <div style="display:flex;align-items:center;gap:6px;margin-top:4px">
          selection size (cells):
          <input id="hud-cols" type="number" min="1" max="${MAX_CARD_W}" value="1" title="cells wide"
            style="width:48px"> ×
          <input id="hud-rows" type="number" min="1" max="${MAX_CARD_H}" value="1" title="cells tall"
            style="width:48px">
        </div>
        <textarea id="hud-html" rows="4" spellcheck="false"
          placeholder="&lt;h3&gt;Hello&lt;/h3&gt;&lt;p&gt;Your HTML&lt;/p&gt;"
          style="display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:4px;resize:vertical;font:12px/1.4 ui-monospace,monospace;color:#c9d1d9;background:#0d1117;border:1px solid #21262d;border-radius:4px"></textarea>
        <button id="hud-put" style="margin-top:4px;width:100%">put in the selected cells</button>
        <div style="color:#6e7681">on your wall only: with the select tool, drag over cells (up to ${MAX_CARD_W} × ${MAX_CARD_H}); the HTML becomes one card of that size</div>
      </div>`;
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

    // Render path: the native one only where the browser has it.
    const native = $('hud-native') as HTMLButtonElement;
    const overlay = $('hud-overlay') as HTMLButtonElement;
    native.disabled = !HIC_NATIVE;
    const showPath = () => {
      native.style.fontWeight = this.path === 'native' ? '700' : '400';
      overlay.style.fontWeight = this.path === 'overlay' ? '700' : '400';
      $('hud-path-note').textContent = HIC_NATIVE ? '' : 'this browser cannot draw into the canvas';
    };
    native.addEventListener('click', () => {
      this.setRenderPath('native');
      showPath();
    });
    overlay.addEventListener('click', () => {
      this.setRenderPath('overlay');
      showPath();
    });
    showPath();

    this.htmlInput = $('hud-html') as HTMLTextAreaElement;
    this.putButton = $('hud-put') as HTMLButtonElement;
    this.putButton.addEventListener('click', () => this.putHtml());
    this.htmlInput.addEventListener('input', () => this.updateHtmlBox());

    this.moveButton = $('hud-move') as HTMLButtonElement;
    this.selectButton = $('hud-select') as HTMLButtonElement;
    this.moveButton.addEventListener('click', () => this.setTool('move'));
    this.selectButton.addEventListener('click', () => this.setTool('select'));

    // Typing a size changes the selection from its top-left corner.
    const size = () => {
      if (!this.selection) return;
      this.setSelection(resizeRect(
        this.selection, Number(this.colsInput.value), Number(this.rowsInput.value),
      ));
    };
    this.colsInput = $('hud-cols') as HTMLInputElement;
    this.rowsInput = $('hud-rows') as HTMLInputElement;
    this.colsInput.addEventListener('input', size);
    this.rowsInput.addEventListener('input', size);
    this.tool = 'select';
    this.setTool('move');
    this.updateHtmlBox();
    this.showReadout();
  }

  /** Text of the readout at the top left: the wall shown, and the cells selected last. */
  private showReadout(): void {
    const s = this.selection;
    this.hud.textContent =
      `${this.spaces.current} wall\n` +
      (s
        ? `${rectLabel(s)} cells from (${s.x}, ${s.y})`
        : 'select cells: click one, or drag with the select tool');
  }

  /** Put the HTML from the HUD into the selected cells of the private wall, as one card. */
  private putHtml(): void {
    if (this.spaces.current !== 'private' || !this.selection) return;
    const html = sanitizeHtml(this.htmlInput.value);
    if (!html.trim()) return; // nothing in it was allowed
    this.privateCards = placeHtml(this.privateCards, this.selection, html);
    savePrivateLayout(this.privateCards);
    this.rebuildIndex();
  }

  /** Keep the "put HTML in a selection" controls in step with the selection and the wall shown. */
  private updateHtmlBox(): void {
    const onPrivateWall = this.spaces.current === 'private';
    const s = this.selection;
    document.getElementById('hud-target')!.textContent = s
      ? `${rectLabel(s)} at (${s.x}, ${s.y})`
      : 'nothing selected';
    if (s) {
      if (document.activeElement !== this.colsInput) this.colsInput.value = String(s.w);
      if (document.activeElement !== this.rowsInput) this.rowsInput.value = String(s.h);
    }
    this.putButton.disabled =
      !onPrivateWall || !s || this.htmlInput.value.trim() === '';
    this.putButton.textContent = s && (s.w > 1 || s.h > 1)
      ? 'merge into one card'
      : 'put in the selected cell';
    this.putButton.title = onPrivateWall ? '' : 'switch to your wall first';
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
      this.dirty = false;
      if (this.path === 'native') {
        // The browser paints, then calls onpaint, which redraws everything.
        this.markDrawnCards();
        this.canvas.requestPaint();
      } else {
        this.draw();
        this.placeCards();
      }
    }
    requestAnimationFrame(this.loop);
  }

  // ---- rendering ----

  /** The wall and, on the native path, the cards. On that path this runs inside the paint event. */
  private draw(): void {
    const { ctx, cam, canvas } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    this.drawTint();
    this.drawGrid();
    this.drawSelection();
    if (this.path === 'native') this.paintCards();
    this.drawSelection(true);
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
   * The cell grid: a line on every cell corner, so each card sits
   * exactly in its cells. The grid belongs to the wall and moves with
   * it: panning carries it along, and zooming out makes the cells
   * smaller and the lines closer together.
   */
  private drawGrid(): void {
    const { ctx, cam } = this;
    const tl = cam.screenToWorld(0, 0);
    const br = cam.screenToWorld(cam.vw, cam.vh);

    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(139, 148, 158, 0.10)';
    ctx.beginPath();
    // Corner numbers on screen, from the first one visible to the last.
    // Each line is placed from its own corner, so rounding never adds up.
    for (let i = Math.ceil(tl.x / CELL_W); i * CELL_W <= br.x; i++) {
      const sx = Math.round(cam.worldToScreen(i * CELL_W, 0).x) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, cam.vh);
    }
    for (let j = Math.ceil(tl.y / CELL_H); j * CELL_H <= br.y; j++) {
      const sy = Math.round(cam.worldToScreen(0, j * CELL_H).y) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(cam.vw, sy);
    }
    ctx.stroke();
  }

  /**
   * The selected cells. Drawn twice: first a fill under the cards, then
   * (with `frame`) the outline and the size, over them. Cells that a card
   * covers are marked, because putting HTML there replaces that card.
   */
  private drawSelection(frame = false): void {
    const s = this.selection;
    if (!s) return;
    const { ctx, cam } = this;
    // The private wall reads warm, as in drawTint(); elsewhere the selection is only a clicked cell.
    const warm = this.spaces.current === 'private';
    const accent = warm ? '255, 190, 110' : '88, 166, 255';

    if (!frame) {
      ctx.fillStyle = `rgba(${accent}, 0.14)`;
      for (let i = 0; i < s.w; i++) {
        for (let j = 0; j < s.h; j++) {
          const p = cam.worldToScreen((s.x + i) * CELL_W, (s.y + j) * CELL_H);
          ctx.fillRect(p.x, p.y, CELL_W * cam.zoom, CELL_H * cam.zoom);
        }
      }
      return;
    }

    const tl = cam.worldToScreen(s.x * CELL_W, s.y * CELL_H);
    const w = s.w * CELL_W * cam.zoom;
    const h = s.h * CELL_H * cam.zoom;

    // Cells a card covers, so the user sees what a merge would replace.
    if (warm) {
      ctx.fillStyle = 'rgba(248, 81, 73, 0.22)';
      for (const { card } of this.blocks) {
        if (!touchesCard(s, card)) continue;
        const p = cam.worldToScreen(card.cx * CELL_W, card.cy * CELL_H);
        const x = Math.max(tl.x, p.x);
        const y = Math.max(tl.y, p.y);
        const right = Math.min(tl.x + w, p.x + card.wCells * CELL_W * cam.zoom);
        const bottom = Math.min(tl.y + h, p.y + card.hCells * CELL_H * cam.zoom);
        if (right > x && bottom > y) ctx.fillRect(x, y, right - x, bottom - y);
      }
    }

    ctx.lineWidth = 2;
    ctx.strokeStyle = `rgba(${accent}, 0.9)`;
    ctx.strokeRect(tl.x + 1, tl.y + 1, w - 2, h - 2);

    // The size, in a small tag on the top-left corner.
    const label = rectLabel(s);
    ctx.font = '12px ui-monospace, monospace';
    const tagW = ctx.measureText(label).width + 12;
    const tagH = 20;
    const tagX = tl.x;
    // Inside the selection when there is no room for the tag above it.
    const tagY = tl.y - tagH - 4 >= 0 ? tl.y - tagH - 4 : tl.y + 4;
    ctx.fillStyle = warm ? '#3b2f0e' : '#0d2f52';
    ctx.beginPath();
    ctx.roundRect(tagX, tagY, tagW, tagH, 4);
    ctx.fill();
    ctx.fillStyle = '#e6edf3';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, tagX + 6, tagY + tagH / 2 + 1);
  }

  /** The cards that are at least partly on screen. */
  private visibleCards(): CardElement[] {
    const { cam } = this;
    const tl = cam.screenToWorld(0, 0);
    const br = cam.screenToWorld(cam.vw, cam.vh);
    // The index keys a card by its top-left cell, so look one full card
    // span beyond the viewport.
    const padX = MAX_SPAN_X * CELL_W;
    const padY = MAX_SPAN_Y * CELL_H;
    const candidates = this.index.queryRect(
      tl.x - padX, tl.y - padY,
      br.x - tl.x + padX * 2, br.y - tl.y + padY * 2,
    );
    const out: CardElement[] = [];
    for (const b of candidates) {
      const c = this.elements.get(b.id);
      if (!c) continue;
      const p = cam.worldToScreen(c.x, c.y);
      const sw = c.w * cam.zoom;
      const sh = c.h * cam.zoom;
      const onScreen =
        sw >= 1 && sh >= 1 &&
        p.x + sw >= 0 && p.y + sh >= 0 && p.x <= cam.vw && p.y <= cam.vh;
      if (onScreen) out.push(c);
    }
    return out;
  }

  /**
   * Canvas path: only the cards about to be drawn take clicks. Chrome
   * leaves a card's click area where it was last drawn, so a card that
   * has left the screen has to be switched off, or it would still take
   * clicks where it used to be.
   */
  private markDrawnCards(): void {
    const visible = new Set(this.visibleCards());
    for (const entry of this.elements.values()) {
      const drawn = visible.has(entry);
      if (drawn === entry.drawn) continue;
      entry.el.classList.toggle('is-drawn', drawn);
      entry.drawn = drawn;
    }
  }

  /** Native path: draw each visible card where its cell is on screen. */
  private paintCards(): void {
    const { ctx, cam } = this;
    for (const c of this.visibleCards()) {
      const p = cam.worldToScreen(c.x, c.y);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.drawElementImage(c.el, 0, 0);
      ctx.restore();
    }
  }

  /** Overlay path: move each card element to where its cell is on screen. */
  private placeCards(): void {
    const { cam } = this;
    const visible = new Set(this.visibleCards());
    for (const c of this.elements.values()) {
      const off = !visible.has(c);
      if (off !== c.offscreen) {
        c.el.classList.toggle('is-offscreen', off);
        c.offscreen = off;
      }
      if (off) continue;
      const p = cam.worldToScreen(c.x, c.y);
      c.el.style.transform = `translate(${p.x}px, ${p.y}px) scale(${cam.zoom})`;
    }
    // The switch fade covers the canvas, so the layer above it fades too.
    this.overlay.style.opacity = String(1 - this.fade);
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
