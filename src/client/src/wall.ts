import { Camera, isControl } from './camera';
import { SpatialIndex, cellAt, type Entity } from './spatial';
import { CELL_W, CELL_H, MAX_CARD_W, MAX_CARD_H } from '../../shared/coords';
import { Spaces } from './spaces';
import {
  publicLayout, loadPrivateLayout, savePrivateLayout, moveCard, resizeCard,
  CARD_PALETTE,
  type LayoutCard,
} from './layouts';
import {
  rectBetween, resizeRect, rectLabel, singleCell, placeHtml, touchesCard, type CellRect,
} from './selection';
import { cardClassName, cardMarkup } from './templates';
import { sanitizeHtml } from './sanitize';
import { WallGL, type CardDraw } from './gl';
import { EffectManager, type EffectFrame } from './effects';
import {
  CARD_SHADER_EXAMPLE, WALL_SHADER_EXAMPLE, SHADER_PRESETS, splitShaders, compileEffect,
  loadWallShader, saveWallShader, shaderAnimates,
} from './shaders';

// Two separate walls on one canvas: a public wall with an admin-set
// layout, and a private wall the user edits. Spaces decides which one is
// shown (see spaces.ts); this class draws and edits the active one.
//
// The wall canvas has a WebGL context (see gl.ts) and holds the card
// elements. Each frame, Chrome's picture of every visible card is put
// into a texture and drawn through that card's shaders, then the grid,
// selection and switch ring are added, and last the shader of the wall
// runs over everything if the user wrote one (see shaders.ts).

/**
 * What a drag on the wall does in the private wall: 'move' pans the wall
 * or drags a card, 'select' draws a rectangle of cells.
 */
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
  /** Whether the element takes clicks, which is only while it is drawn. */
  drawn: boolean;
  /** The card's picture, as last uploaded. Absent until the browser has painted the card. */
  tex?: WebGLTexture;
  /** The element or its size changed after the last upload. */
  stale: boolean;
  /**
   * How many times its size in cells the card is laid out at, so its
   * picture has real pixels when the wall is zoomed in (see pictureScale).
   */
  scale: number;
  /** The shaders of the card, compiled. One pass each, in order. */
  programs: WebGLProgram[];
  shaderCode: string;
  /** Whether the card's shader reads `time`, so the wall redraws for it. */
  animates: boolean;
  /** Whether the browser was told where the card is drawn. */
  placed: boolean;
  /** The last position told to the browser, to skip calls that repeat it. */
  placedAt: string;
}

/** Largest card span in cells; keep in step with resizeCard(). */
const MAX_SPAN_X = MAX_CARD_W;
const MAX_SPAN_Y = MAX_CARD_H;

/** localStorage flag: the welcome overlay was dismissed. */
const SEEN_KEY = 'todaywall.welcomed';

/** Dark fade over the cut to another space, so the switch is not abrupt (ms). */
const FADE_MS = 260;

export class Wall {
  /** The tint, grid and the fill of the selection, under the cards. */
  private ctx: CanvasRenderingContext2D;
  private under: HTMLCanvasElement;
  /** The outline of the selection and the switch ring, over the cards. */
  private octx: CanvasRenderingContext2D;
  private over: HTMLCanvasElement;
  private gl: WallGL;
  /** Custom effects: canvas draws, shaders over the wall, html overlays. */
  private effects = new EffectManager();
  private cam: Camera;
  private spaces: Spaces;
  private stage: HTMLElement;
  private index = new SpatialIndex<Block>();
  /** Same cards as the index, for hit tests that span more than one cell. */
  private blocks: Block[] = [];
  /** One HTML element per card of the active wall. */
  private elements = new Map<string, CardElement>();
  /** The shaders of the wall shown, compiled, newest last. */
  private wallPrograms: WebGLProgram[] = [];
  private wallShaderCode: string | null = null;
  private wallAnimates = false;
  private privateCards: LayoutCard[];
  private hover: string | null = null;
  private dragging: { id: string; offCx: number; offCy: number } | null = null;
  /** The cells chosen on the private wall: where "put HTML" puts it. */
  private selection: CellRect | null = null;
  /** A selection being dragged out: the cell where the drag began, and its pointer. */
  private marquee: { pointerId: number; anchor: { x: number; y: number } } | null = null;
  private htmlInput!: HTMLTextAreaElement;
  private putButton!: HTMLButtonElement;
  private colsInput!: HTMLInputElement;
  private rowsInput!: HTMLInputElement;
  private cardShaderInput!: HTMLTextAreaElement;
  private cardShaderButton!: HTMLButtonElement;
  private wallShaderInput!: HTMLTextAreaElement;
  /** The status pill's idle timer. */
  private idleTimer: number | undefined;
  private dirty = true;
  /**
   * Whether the 2D layers under and over the cards changed since the
   * last frame. Setting the wall dirty for any reason but a shader's
   * animation marks them changed, so a frame that only advances a
   * shader does not upload them again.
   */
  private layersDirty = true;

  /** A frame is due, and the 2D layers may have changed. */
  private markDirty(): void {
    this.dirty = true;
    this.layersDirty = true;
  }
  /**
   * A frame is due, but only because a card's picture arrived or a
   * shader changed: the 2D layers did not change, so the next frame
   * redraws neither of them and re-uploads neither of them.
   */
  private markFrameDirty(): void {
    this.dirty = true;
  }
  private fade = 0;
  private lastFrame = 0;
  private lastProgress = 0;
  private started = performance.now();

  constructor(
    private canvas: HTMLCanvasElement,
    private hud: HTMLElement,
  ) {
    this.under = document.createElement('canvas');
    this.over = document.createElement('canvas');
    this.ctx = this.under.getContext('2d') as CanvasRenderingContext2D;
    this.octx = this.over.getContext('2d') as CanvasRenderingContext2D;
    this.gl = new WallGL(canvas);
    this.hud = hud;
    this.stage = document.getElementById('stage') as HTMLElement;
    // The stylesheet lets drawn cards take clicks (cards.css).
    this.stage.classList.add('hic-native');

    // Input is taken on the stage, which contains the canvas and the card
    // layer, so cards behave the same on both paths.
    this.cam = new Camera(canvas, () => {
      this.markDirty();
    }, this.stage);
    this.spaces = new Spaces(this.cam, () => this.onSpaceChange());
    this.cam.onUserZoom = (dir) => this.spaces.userZoom(dir);
    this.privateCards = loadPrivateLayout();

    // The browser clears the canvas whenever it paints the cards, and
    // then calls this. So each frame is drawn here: the cards' pictures
    // are taken first, because that is when they are current.
    canvas.onpaint = (e) => {
      this.uploadCards(e);
      this.render();
    };

    this.rebuildIndex();
    this.attachResize();
    this.attachPointer();
    this.buildHud();

    // The atmosphere: a soft light that reads as depth over the flat
    // grid. It is still, so it draws one frame with the under layer and
    // costs nothing between (perf commit 3).
    this.setCanvasEffect('atmosphere', 'under', (ctx, f) => {
      const r = Math.max(f.vw, f.vh) * 0.75;
      const g = ctx.createRadialGradient(f.vw / 2, f.vh / 2, 0, f.vw / 2, f.vh / 2, r);
      const warm = this.spaces.current === 'private';
      g.addColorStop(0, warm ? 'rgba(255, 190, 110, 0.05)' : 'rgba(88, 166, 255, 0.05)');
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, f.vw, f.vh);
    });

    // The shader saved for the space the wall opens on is applied here;
    // otherwise it would only be applied after the first switch. The
    // box in the panel is filled in when the HUD is built.
    const savedShader = loadWallShader(this.spaces.current);
    this.setWallShader(savedShader, false);

    this.lastFrame = performance.now();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---- data ----

  /**
   * The resolution step for the cards' pictures: 1, 2 or 3, whichever is
   * the smallest not below the zoom. A picture taken at this step has a
   * real pixel for each on screen when the wall is zoomed in. It changes
   * only when the zoom crosses a step, so the cards are not laid out
   * again on every frame of a zoom.
   */
  private pictureScale(): number {
    const z = this.cam.zoom;
    if (z > 2) return 3;
    if (z > 1) return 2;
    return 1;
  }

  private rebuildIndex(): void {
    const cards =
      this.spaces.current === 'private' ? this.privateCards : publicLayout();
    this.blocks = cards.map((card) => ({
      id: card.id, cx: card.cx, cy: card.cy, card,
    }));
    this.index = new SpatialIndex<Block>();
    for (const b of this.blocks) this.index.insert(b);
    this.syncCardElements();
    // The cards were laid out at the current step; recorded here, so the
    // loop's step compare does not ask for a second rebuild right away.
    this.lastScale = this.pictureScale();
    this.markDirty();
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
        el.innerHTML = `<div class="card__inner">${markup}</div>`;
        this.canvas.append(el);
        entry = {
          el, markup, className, x: 0, y: 0, w: 0, h: 0, drawn: false,
          stale: true, scale: 1, programs: [], shaderCode: '', animates: false,
          placed: false, placedAt: '',
        };
        this.elements.set(card.id, entry);
      }
      if (entry.markup !== markup) {
        entry.el.innerHTML = `<div class="card__inner">${markup}</div>`;
        entry.markup = markup;
        entry.stale = true;
      }
      if (entry.className !== className) {
        entry.el.className = className;
        entry.className = className;
        entry.stale = true;
      }
      entry.x = card.cx * CELL_W;
      entry.y = card.cy * CELL_H;
      // The card is a box `scale` times its size in cells, and what is
      // inside it is zoomed to match, so a zoomed-in card is sharp
      // (see pictureScale). It is drawn back down to the cell size.
      const scale = this.pictureScale();
      const w = card.wCells * CELL_W;
      const h = card.hCells * CELL_H;
      if (entry.w !== w || entry.h !== h || entry.scale !== scale) {
        entry.el.style.width = `${w * scale}px`;
        entry.el.style.height = `${h * scale}px`;
        entry.el.style.setProperty('--scale', String(scale));
        entry.w = w * scale;
        entry.h = h * scale;
        entry.scale = scale;
        entry.stale = true;
      }
      const code = card.shaders ?? '';
      if (code !== entry.shaderCode) {
        const old = entry.programs;
        entry.shaderCode = code;
        entry.programs = this.compileShaders(code);
        entry.animates = shaderAnimates(code);
        // The replaced programs are dropped, so a GPU feature is not held
        // by programs that no card shows any more.
        for (const p of old) this.gl.releaseProgram(p);
      }
    }
    for (const [id, entry] of this.elements) {
      if (live.has(id)) continue;
      // The geometry is cleared while the element is still the canvas's
      // child; the call is only valid in that state, and the removal
      // after it frees the element.
      this.canvas.clearElementGeometry(entry.el);
      entry.el.remove();
      if (entry.tex) this.gl.release(entry.tex);
      this.elements.delete(id);
    }
    this.markDirty();
  }

  /** Compile the shaders of a card. One that does not compile is left out and reported in the console. */
  private compileShaders(code: string): WebGLProgram[] {
    const programs: WebGLProgram[] = [];
    for (const part of splitShaders(code)) {
      const result = compileEffect(this.gl.gl, part);
      if ('program' in result) programs.push(result.program);
      else console.warn('a card shader was left out:', result.error);
    }
    return programs;
  }

  /**
   * Take the browser's picture of every card that is new or has changed
   * since the last paint. A card the browser has not painted yet is
   * asked for again.
   */
  private uploadCards(event: CanvasPaintEvent): void {
    const changed = event.changedElements;
    let waiting = false;
    let uploaded = false;
    for (const entry of this.elements.values()) {
      const touched = changed.some((el) => el === entry.el || entry.el.contains(el));
      if (entry.tex && !entry.stale && !touched) continue;
      if (!entry.tex) entry.tex = this.gl.createTexture();
      try {
        this.gl.upload(entry.tex, entry.el, entry.w, entry.h);
        entry.stale = false;
        uploaded = true;
      } catch {
        waiting = true; // no picture of the card yet
      }
    }
    // A card with a new picture needs one more frame to show it. A paint
    // that changed nothing (the usual case while a shader animates) must
    // not ask for the 2D layers to be drawn and uploaded again.
    if (uploaded) this.markFrameDirty();
    if (waiting) this.canvas.requestPaint();
  }

  private onSpaceChange(): void {
    this.dragging = null;
    // A selection of the wall just left says nothing about the wall shown now.
    this.marquee = null;
    this.closeCellMenu();
    this.setSelection(null);
    this.cam.locked = false;
    this.setHover(null);
    this.stage.style.cursor = 'default';
    this.fade = 1;
    this.rebuildIndex();
    const wallShader = loadWallShader(this.spaces.current);
    this.setWallShader(wallShader, false);
    this.wallShaderInput.value = wallShader ?? '';
    this.updateHtmlBox();
  }

  /**
   * Give the wall shown a shader. The text is compiled at once, so a
   * shader that does not compile is refused with the compiler's message
   * and the wall keeps the shader it had.
   */
  private setWallShader(code: string | null, save: boolean): { error?: string } {
    const programs: WebGLProgram[] = [];
    if (code !== null) {
      for (const part of splitShaders(code)) {
        const result = compileEffect(this.gl.gl, part);
        if ('error' in result) {
          for (const p of programs) this.gl.releaseProgram(p);
          return { error: result.error };
        }
        programs.push(result.program);
      }
    }
    for (const p of this.wallPrograms) this.gl.releaseProgram(p);
    this.wallPrograms = programs;
    this.wallShaderCode = programs.length > 0 ? code : null;
    this.wallAnimates = shaderAnimates(code ?? '');
    if (save) saveWallShader(this.spaces.current, this.wallShaderCode);
    this.markDirty();
    return {};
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
      this.under.width = this.over.width = this.canvas.width;
      this.under.height = this.over.height = this.canvas.height;
      this.markDirty();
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
      stage.style.cursor = block
        ? (this.spaces.current === 'private' ? 'grab' : 'pointer')
        : 'default';
    });

    // Where the pointer went down. A press that then moved is a pan, a
    // card drag or a selection, and must not also count as a click on a cell.
    let downAt: { x: number; y: number; button: number } | null = null;

    stage.addEventListener('pointerdown', (e) => {
      downAt = { x: e.clientX, y: e.clientY, button: e.button };
      // The camera pans with the left button, so a press on a control
      // inside a card is left to the control. A middle-drag selects.
      if (this.spaces.current !== 'private') return;
      if (e.button === 1) {
        e.preventDefault();
        this.marquee = { pointerId: e.pointerId, anchor: cellOf(e) };
        this.setSelection(singleCell(this.marquee.anchor.x, this.marquee.anchor.y));
        stage.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 0 || isControl(e.target)) return;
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
      this.markDirty();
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

    // What a click at a cell opens the menu on: a click inside the
    // selection already on the wall keeps that selection — the menu
    // works on it (add fills it whole); any other click selects the
    // cell or the card under the pointer and opens the menu on that.
    // The card under the pointer is what view and delete aim at.
    const menuTarget = (c: { x: number; y: number }): { rect: CellRect; block: Block | null } => {
      const block = blockAt(c);
      const sel = this.selection;
      const insideSel: boolean = !!sel &&
        c.x >= sel.x && c.x < sel.x + sel.w &&
        c.y >= sel.y && c.y < sel.y + sel.h;
      const rect: CellRect = insideSel && sel
        ? sel
        : block
          ? { x: block.card.cx, y: block.card.cy, w: block.card.wCells, h: block.card.hCells }
          : singleCell(c.x, c.y);
      return { rect, block };
    };

    // A left click that stayed in place opens the cell menu at the cell.
    stage.addEventListener('click', (e) => {
      const moved = downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4;
      const button = downAt?.button;
      downAt = null;
      if (moved || button !== 0) return;
      if (this.spaces.current !== 'private') return;
      const c = cellOf(e);
      const { rect, block } = menuTarget(c);
      this.setSelection(rect);
      this.openCellMenu(c, rect, block?.card ?? null, e.clientX, e.clientY);
      this.updateHtmlBox();
    });

    // A right click opens the same menu at the pointer, and the
    // browser's own menu is kept out of the canvas. A right click on a
    // control inside a card keeps the native menu (a link is still a
    // link), and one on the menu itself changes nothing. On the public
    // wall, which is read-only, the native menu stays (copying text).
    stage.addEventListener('contextmenu', (e) => {
      if (this.menu && this.menu.contains(e.target as Node)) {
        e.preventDefault();
        return;
      }
      if (isControl(e.target) || this.spaces.current !== 'private') return;
      e.preventDefault();
      const c = cellOf(e);
      const { rect, block } = menuTarget(c);
      this.setSelection(rect);
      this.openCellMenu(c, rect, block?.card ?? null, e.clientX, e.clientY);
      this.updateHtmlBox();
    });

    // Escape drops the menu first, then the selection.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.target === this.htmlInput) return;
      if (this.closeCellMenu()) return;
      this.setSelection(null);
    });

    // A click or scroll anywhere outside the menu closes it.
    window.addEventListener('pointerdown', (e) => {
      if (!this.menu || this.menu.contains(e.target as Node)) return;
      this.closeCellMenu();
    });
    window.addEventListener('blur', () => this.closeCellMenu());
    // A double-click grows the card that was clicked; a menu left open
    // over it would work on a stale rectangle, so it goes.
    stage.addEventListener('dblclick', () => this.closeCellMenu());
    // A selection of the wall just left says nothing about the wall
    // shown now, and neither does its menu. The wall closes it in the
    // space-change path itself (see onSpaceChange).
  }

  /**
   * The menu a left click on the private wall opens: actions that follow
   * what the click hit. It is a plain element over the stage so it can
   * never be captured by the canvas's painting.
   */
  private menu: HTMLElement | null = null;

  /** Close the cell menu; true when there was one to close. */
  private closeCellMenu(): boolean {
    if (!this.menu) return false;
    this.menu.remove();
    this.menu = null;
    return true;
  }

  /** The kinds the palette offers, for the menu's add list. */
  private openCellMenu(
    cell: { x: number; y: number },
    rect: CellRect,
    card: LayoutCard | null,
    x: number,
    y: number,
  ): void {
    this.closeCellMenu();
    const menu = document.createElement('div');
    menu.className = 'cell-menu';
    // Empty cells can take a new card; anything under the click can be
    // viewed or cleared. Both can be true for a selection over several
    // cards and one empty cell.
    const occupied = card !== null;
    const actions: string[] = [];
    // Adding: the palette kinds as one folded list, unfolded by the
    // "add" flyout. A new card takes the whole rect (the card the click
    // hit, or the cells picked with the middle button).
    actions.push(`<div class="cell-menu__add">
      <button type="button" class="cell-menu__head">add</button>
      <div class="cell-menu__kinds">${
        CARD_PALETTE.map((p) =>
          `<button type="button" class="cell-menu__kind" data-kind="${p.kind}" data-look="${p.data.look ?? ''}" data-name="${p.name}" title="${p.hint}">
            <span class="hud-palette__chip hud-palette__chip--${p.kind}"></span>${p.name}
          </button>`).join('')
      }</div>
    </div>`);
    if (occupied) {
      actions.push(`<button type="button" class="cell-menu__act" data-act="view">view</button>`);
      actions.push(`<button type="button" class="cell-menu__act" data-act="delete">delete</button>`);
    }
    menu.innerHTML = actions.join('');
    const at = (sx: number, sy: number) => {
      const sw = window.innerWidth, sh = window.innerHeight;
      menu.style.left = `${Math.min(x, sw - 150)}px`;
      menu.style.top = `${Math.min(y, sh - 140)}px`;
      void sx; void sy;
    };
    at(x, y);
    // add: a kind click creates a card of the whole rect's size.
    for (const kindButton of menu.querySelectorAll<HTMLButtonElement>('.cell-menu__kind')) {
      kindButton.addEventListener('click', () => {
        this.closeCellMenu();
        const spec = CARD_PALETTE.find(
          (p) => p.kind === kindButton.dataset.kind &&
            (kindButton.dataset.name === '' || p.name === kindButton.dataset.name),
        );
        if (!spec) return;
        this.addCardOfKind(spec.kind, kindButton.dataset.name ?? '', rect);
      });
    }
    const view = menu.querySelector<HTMLButtonElement>('[data-act="view"]');
    view?.addEventListener('click', () => {
      this.closeCellMenu();
      if (card) this.viewCard(card, cell);
    });
    const del = menu.querySelector<HTMLButtonElement>('[data-act="delete"]');
    del?.addEventListener('click', () => {
      this.closeCellMenu();
      // Delete clears the whole area the menu was opened on, not only
      // the card under the click.
      this.deleteArea(rect);
    });
    // The menu measures itself now that it is in the tree, so the clamp
    // keeps the whole box on screen.
    this.stage.appendChild(menu);
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - box.width - 6))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - box.height - 6))}px`;
    this.menu = menu;
  }

  /** Remove every card that covers any cell of the rectangle. */
  private deleteArea(rect: CellRect): void {
    const kept = this.privateCards.filter((c) => !touchesCard(rect, c));
    if (kept.length === this.privateCards.length) return;
    this.privateCards = kept;
    savePrivateLayout(this.privateCards);
    this.rebuildIndex();
    // The area was cleared, so the selection goes with it.
    this.setSelection(null);
    this.toast('cleared');
  }

  /**
   * Open a card in a new tab as big as the tab can show: the card keeps
   * its cell ratio and is fitted to the tab first by width or height,
   * then shown at that scale. The tab is the same app's page with the
   * card in the URL (see src/client/src/view.ts), so a reload finds its
   * card again and the address can be shared.
   */
  private viewCard(card: LayoutCard, cell: { x: number; y: number }): void {
    const payload = encodeURIComponent(JSON.stringify({
      kind: card.kind, label: card.label,
      w: card.wCells, h: card.hCells,
      data: card.data ?? {}, html: card.html ?? '',
      at: `${cell.x},${cell.y}`,
    }));
    window.open(`${window.location.pathname}?view=${payload}`, '_blank', 'noopener');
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
    this.markDirty();
  }

  /** Highlight the card under the pointer, on whichever path it is shown. */
  private setHover(id: string | null): void {
    if (id === this.hover) return;
    this.elements.get(this.hover ?? '')?.el.classList.remove('is-hover');
    this.elements.get(id ?? '')?.el.classList.add('is-hover');
    this.hover = id;
    this.markDirty();
  }

  // ---- HUD ----

  private buildHud(): void {
    const wrap = document.createElement('div');
    wrap.id = 'hud-panel';

    // A section of the panel with a heading that folds its body away.
    const section = (title: string, body: string, open = true) => `
      <section class="hud-sec${open ? ' is-open' : ''}">
        <button type="button" class="hud-sec__head">${title}<span class="hud-sec__mark"></span></button>
        <div class="hud-sec__body">${body}</div>
      </section>`;

    const slider = (id: string, label: string, min: number, max: number, step: number) => `
      <label class="hud-field">${label} <span id="${id}-value"></span>
        <input id="${id}" type="range" min="${min}" max="${max}" step="${step}">
      </label>`;

    const box = 'display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:4px;resize:vertical;font:12px/1.4 ui-monospace,monospace;color:#c9d1d9;background:#0d1117;border:1px solid #21262d;border-radius:4px';
    // A multi-line example as the placeholder of a text box.
    const shaderPlaceholder = (code: string) =>
      code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '&#10;');

    // One button of the palette of card kinds.
    const paletteButton = (p: (typeof CARD_PALETTE)[number]) =>
      `<button type="button" class="hud-palette__item" data-kind="${p.kind}" data-look="${p.data.look ?? ''}" data-name="${p.name}" title="${p.hint}">
         <span class="hud-palette__chip hud-palette__chip--${p.kind}"></span>${p.name}
       </button>`;

    wrap.innerHTML = `
      <div class="hud-brand">Today Wall<span>spatial walls for campus life</span></div>

      ${section('wall', `
      <div class="hud-seg">
        <button id="hud-public">public</button>
        <button id="hud-private">my wall</button>
      </div>
      <div id="hud-exit" class="hud-hint"></div>
      <div class="hud-sub">switch thresholds</div>
      ${slider('hud-out', 'my wall → public at zoom ≤', 6, 70, 1)}
      ${slider('hud-in', 'public → my wall at zoom ≥', 130, 750, 1)}
      <div class="hud-field">confirm the switch:
        <span class="hud-seg hud-seg--inline">
          <button id="hud-bounce">bounce</button>
          <button id="hud-hold">hold</button>
        </span>
      </div>
      <div id="hud-row-repeat">${slider('hud-repeat', 'hit the limit again within', 300, 4000, 100)}</div>
      <div id="hud-row-commit">${slider('hud-commit', 'keep zooming for', 80, 1000, 10)}</div>
      <div id="hud-hint" class="hud-hint"></div>
      `)}

      ${section('add content', `
      <div id="hud-target-wrap">selection: <span id="hud-target"></span></div>
      <div class="hud-field">selection size (cells):
        <input id="hud-cols" type="number" min="1" max="${MAX_CARD_W}" value="1" title="cells wide"> ×
        <input id="hud-rows" type="number" min="1" max="${MAX_CARD_H}" value="1" title="cells tall">
      </div>
      <textarea id="hud-html" rows="4" spellcheck="false"
        placeholder="&lt;h3&gt;Hello&lt;/h3&gt;&lt;p&gt;Your HTML&lt;/p&gt;" style="${box}"></textarea>
      <button id="hud-put" class="hud-primary" style="margin-top:6px;width:100%">put in the selected cells</button>
      <div class="hud-hint">middle-drag picks the cells; or write HTML; on your wall only, up to ${MAX_CARD_W} × ${MAX_CARD_H} cells</div>
      <div class="hud-palette">${CARD_PALETTE.map(paletteButton).join('')}</div>
      `)}

      ${section('effects', `
      <div class="hud-sub">shader on a card</div>
      <textarea id="hud-card-shader" rows="7" spellcheck="false" placeholder="${shaderPlaceholder(CARD_SHADER_EXAMPLE)}"
        style="${box}"></textarea>
      <div style="display:flex;gap:6px;margin-top:6px">
        <select id="hud-card-presets" class="hud-presets" title="Shaders that come with the app"></select>
        <button id="hud-card-put" class="hud-primary" style="flex:1">apply to the card at the selection</button>
      </div>
      <div id="hud-card-note" class="hud-note"></div>
      <div class="hud-hint">on your wall only. Write <code>vec4 effect(vec2 uv, vec4 color, float time)</code>; <code>pick(uv)</code> reads any point of the card. Several shaders in a row: separate them with a line of <code>---</code>.</div>
      <div class="hud-sub">shader on the whole wall</div>
      <textarea id="hud-wall-shader" rows="7" spellcheck="false" placeholder="${shaderPlaceholder(WALL_SHADER_EXAMPLE)}"
        style="${box}"></textarea>
      <div style="display:flex;gap:6px;margin-top:6px">
        <select id="hud-wall-presets" class="hud-presets" title="Shaders that come with the app"></select>
        <button id="hud-wall-put" class="hud-primary" style="flex:1">apply to this wall</button>
        <button id="hud-wall-clear">remove</button>
      </div>
      <div id="hud-wall-note" class="hud-note"></div>
      <div class="hud-hint">runs over the grid and every card. One function; <code>pick(uv)</code> reads any point of the wall.</div>
      `)}
    `;
    document.body.appendChild(wrap);

    // Folding sections open and shut.
    for (const head of wrap.querySelectorAll('.hud-sec__head')) {
      head.addEventListener('click', () => head.parentElement!.classList.toggle('is-open'));
    }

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

    // The palette: one click adds a card of that kind at the selection,
    // of the selection's whole size (an n × m selection gets n × m).
    for (const button of wrap.querySelectorAll<HTMLButtonElement>('.hud-palette__item')) {
      button.addEventListener('click', () => {
        this.addCardOfKind(
          button.dataset.kind as LayoutCard['kind'],
          button.dataset.name ?? '',
          this.selection,
        );
      });
    }


    this.htmlInput = $('hud-html') as HTMLTextAreaElement;
    this.putButton = $('hud-put') as HTMLButtonElement;
    this.putButton.addEventListener('click', () => this.putHtml());
    this.htmlInput.addEventListener('input', () => this.updateHtmlBox());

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

    this.cardShaderInput = $('hud-card-shader') as HTMLTextAreaElement;
    this.cardShaderButton = $('hud-card-put') as HTMLButtonElement;
    this.cardShaderButton.addEventListener('click', () => this.putCardShader());
    this.wallShaderInput = $('hud-wall-shader') as HTMLTextAreaElement;

    // A menu of the shaders that come with the app fills the box next to
    // it. Each menu lists the presets of its kind first; any fits either box.
    for (const [id, input, where] of [
      ['hud-card-presets', this.cardShaderInput, 'card'],
      ['hud-wall-presets', this.wallShaderInput, 'wall'],
    ] as const) {
      const pick = $(id) as HTMLSelectElement;
      const own = SHADER_PRESETS.map((p, i) => ({ p, i })).filter(({ p }) => p.where === where);
      const other = SHADER_PRESETS.map((p, i) => ({ p, i })).filter(({ p }) => p.where !== where);
      pick.innerHTML = '<option value="">presets…</option>' +
        own.map(({ p, i }) => `<option value="${i}">${p.name}</option>`).join('') +
        (other.length ? `<option disabled>${where === 'card' ? 'for the wall' : 'for a card'}</option>` : '') +
        other.map(({ p, i }) => `<option value="${i}">${p.name}</option>`).join('');
      pick.addEventListener('change', () => {
        const preset = SHADER_PRESETS[Number(pick.value)];
        if (!preset) return;
        input.value = preset.code;
        input.focus();
        pick.value = '';
      });
    }
    const wallNote = $('hud-wall-note');
    const applyWall = (code: string | null) => {
      const result = this.setWallShader(code, true);
      if (!('error' in result)) {
        this.wallShaderInput.value = code ?? '';
        this.toast(code === null ? 'wall shader removed' : 'wall shader applied');
      }
      wallNote.textContent = 'error' in result
        ? `not applied, the shader does not compile:\n${result.error}`
        : '';
    };
    $('hud-wall-put').addEventListener('click', () => applyWall(this.wallShaderInput.value));
    $('hud-wall-clear').addEventListener('click', () => applyWall(null));
    this.wallShaderInput.value = loadWallShader(this.spaces.current) ?? '';
    this.updateHtmlBox();
    this.showReadout();
    this.buildWelcome();
  }

  /**
   * The first-run overlay: what this is and the three gestures. Shown
   * once, until Start is pressed or Escape; the flag survives reloads.
   */
  private buildWelcome(): void {
    let seen = false;
    try { seen = localStorage.getItem(SEEN_KEY) === '1'; } catch { /* private mode */ }
    if (seen) return;
    const el = document.createElement('div');
    el.id = 'welcome';
    el.innerHTML = `
      <div class="welcome__card">
        <h1>Today Wall</h1>
        <p>a spatial wall for campus life — news on the public wall, your own wall one zoom away</p>
        <ul class="welcome__hints">
          <li><span class="welcome__key">drag</span> pan the wall</li>
          <li><span class="welcome__key">scroll</span> zoom in and out</li>
          <li><span class="welcome__key">middle-drag</span> pick the cells to fill</li>
          <li><span class="welcome__key">left-click</span> a cell for add · view · delete</li>
          <li><span class="welcome__key">keep zooming</span> through the edge to switch walls</li>
        </ul>
        <button type="button" class="hud-primary welcome__start">start</button>
      </div>`;
    const close = () => {
      el.classList.add('is-gone');
      el.remove();
      try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* private mode */ }
    };
    el.querySelector('.welcome__start')!.addEventListener('click', close);
    document.body.appendChild(el);
  }

  /** Text of the readout at the top left: the wall shown, and the cells selected last. */
  private showReadout(): void {
    const s = this.selection;
    this.hud.textContent =
      `${this.spaces.current} wall · zoom ${this.cam.zoom.toFixed(2)} · ` +
      (s ? `${rectLabel(s)} from (${s.x}, ${s.y})` : 'nothing selected');
    this.pokePill();
  }

  /** Wake the status pill and start its idle timer. */
  private pokePill(): void {
    this.hud.classList.remove('is-idle');
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.hud.classList.add('is-idle'), 4000) as unknown as number;
  }

  /**
   * A short message that floats at the top centre and fades: what a
   * palette click, an apply or a save just did.
   */
  private toast(text: string): void {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.remove('is-out');
    // Restart the fade even when the same message shows twice.
    void el.offsetWidth;
    el.classList.add('is-out');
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

  /**
   * Add a card of a palette kind at the selection (or at the first free
   * cell right of the origin when nothing is selected), on the private
   * wall only.
   */
  private addCardOfKind(kind: LayoutCard['kind'], name = '', rect: CellRect | null = null): void {
    if (this.spaces.current !== 'private') return;
    // Several palette entries can share a kind (the widgets), so the
    // entry is found by its name too.
    const preset = CARD_PALETTE.find((p) => p.kind === kind && (name === '' || p.name === name))
      ?? CARD_PALETTE.find((p) => p.kind === kind)!;
    const taken = (x: number, y: number) =>
      this.privateCards.some(
        (c) => x >= c.cx && x < c.cx + c.wCells && y >= c.cy && y < c.cy + c.hCells,
      );
    // A new card sits at the selection's top-left cell, or on the first
    // free spot scanning right from the origin, two cells down. A card
    // takes the selection's whole rectangle: w by h cells.
    const span = rect ? { w: rect.w, h: rect.h } : { w: 1, h: 1 };
    let spot: { x: number; y: number } | null = rect ? { x: rect.x, y: rect.y } : null;
    if (spot) {
      // Any card over the rectangle is merged into the new one, as
      // "put HTML" merges over a selection: the whole area is cleared.
      const covered = this.privateCards.filter((c) => touchesCard(rect as CellRect, c));
      if (covered.length > 0) {
        this.privateCards = this.privateCards.filter((c) => !covered.includes(c));
      }
      if (taken(spot.x, spot.y)) spot = null;
    }
    if (!spot) {
      outer: for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          // A big card fits nowhere it overlaps; that cell is checked too.
          let fits = true;
          for (let dy = 0; dy < span.h && fits; dy++) {
            for (let dx = 0; dx < span.w && fits; dx++) {
              if (taken(x + dx, y + dy)) fits = false;
            }
          }
          if (fits) { spot = { x, y }; break outer; }
        }
      }
    }
    if (!spot) return; // the scan found no room; the user can select a cell
    const card: LayoutCard = {
      id: `p-${kind}-${Date.now().toString(36)}`,
      kind, label: preset.name,
      cx: spot.x, cy: spot.y, wCells: span.w, hCells: span.h,
      data: { ...preset.data },
    };
    this.privateCards = [...this.privateCards, card];
    savePrivateLayout(this.privateCards);
    this.rebuildIndex();
    this.setSelection(singleCell(card.cx, card.cy));
    this.toast(`${preset.name} added at (${card.cx}, ${card.cy})`);
  }

  /** Give the shader in the box to the card at the selection of the private wall. */
  private putCardShader(): void {
    const note = document.getElementById('hud-card-note')!;
    const card = this.cardAtSelection();
    if (!card) {
      note.textContent = 'select a cell of a card on your wall first';
      return;
    }
    const code = this.cardShaderInput.value.trim();
    const parts = splitShaders(code);
    // Every shader is tried now, so a mistake is reported when it is made.
    for (const part of parts) {
      const result = compileEffect(this.gl.gl, part);
      if ('error' in result) {
        note.textContent = `not applied, a shader does not compile:\n${result.error}`;
        return;
      }
    }
    this.privateCards = this.privateCards.map((c) =>
      c === card ? { ...c, shaders: code === '' ? undefined : code } : c);
    savePrivateLayout(this.privateCards);
    this.rebuildIndex();
    note.textContent = '';
    this.toast(code === ''
      ? `shader removed from ${card.label}`
      : `${parts.length} shader${parts.length > 1 ? 's' : ''} on ${card.label}`);
  }

  /** The card that covers the top-left cell of the selection, if there is one. */
  private cardAtSelection(): LayoutCard | null {
    if (this.spaces.current !== 'private' || !this.selection) return null;
    const s = this.selection;
    return this.blocks.find(
      (b) => s.x >= b.card.cx && s.x < b.card.cx + b.card.wCells &&
        s.y >= b.card.cy && s.y < b.card.cy + b.card.hCells,
    )?.card ?? null;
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

    // The shader box shows the shaders of the card at the selection.
    const card = this.cardAtSelection();
    this.cardShaderButton.disabled = !card;
    this.cardShaderButton.textContent = card
      ? `apply to ${card.label} (${card.wCells}x${card.hCells})`
      : 'apply to the card at the selection';
    if (document.activeElement !== this.cardShaderInput) {
      this.cardShaderInput.value = card?.shaders ?? '';
    }
  }

  private updateHudLive(): void {
    const setText = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== text) el.textContent = text;
    };
    const s = this.spaces;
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
    // The pill repeats the space and zoom while it is awake.
    this.hud.textContent = `${s.current} wall · zoom ${this.cam.zoom.toFixed(2)} · ${this.selection ? rectLabel(this.selection) : 'no selection'}`;
  }

  // ---- loop ----

  private loop(now: number): void {
    const dt = Math.min(100, now - this.lastFrame);
    this.lastFrame = now;

    this.spaces.tick();
    if (this.spaces.progress !== this.lastProgress) {
      this.lastProgress = this.spaces.progress;
      this.markDirty(); // also clears the ring when a switch is cancelled
    }
    if (this.fade > 0) {
      this.fade = Math.max(0, this.fade - dt / FADE_MS);
      this.markDirty();
    }

    this.updateHudLive();
    if (this.pictureScale() !== this.lastScale) {
      this.lastScale = this.pictureScale();
      this.rebuildIndex();
    }
    // A shader that reads `time`, or an effect that asks for a frame,
    // needs a new frame all the time; anything still sleeps until
    // something changes. The manager's answer covers every kind, the
    // wall's own shader is outside it.
    if (this.wallAnimates || this.effects.animates || this.anyCardAnimates()) this.dirty = true;
    if (this.dirty) {
      this.dirty = false;
      // The frame itself is drawn when the browser paints (canvas.onpaint),
      // which applies the drawn-switch and fills the clocks.
      this.canvas.requestPaint();
    }
    requestAnimationFrame(this.loop);
  }

  // ---- effects: the public injection surface ----

  /**
   * Draw over (or under) the wall with a 2D context each frame the
   * picture is rebuilt. The callback receives the context, the viewport
   * and the camera, so world coordinates are one `worldToScreen` away.
   * Set `animate` for effects that move on their own (clocks, particles);
   * a still effect is drawn only when the wall's picture changes.
   */
  setCanvasEffect(
    id: string, layer: 'under' | 'over',
    draw: (ctx: CanvasRenderingContext2D, frame: EffectFrame) => void,
    animate = false,
  ): void {
    this.effects.set({ kind: 'canvas', id, layer, draw, animate }, this.stage);
    this.markDirty();
  }

  /**
   * Run a GLSL fragment over the finished wall, after the space's own
   * shader when it has one. Same shape users write in the effects
   * panel: `vec4 effect(vec2 uv, vec4 color, float time)`, `pick(uv)`
   * reads any point. Several shaders in a row are separated by '---'.
   */
  setShaderEffect(id: string, code: string): void {
    this.effects.set({ kind: 'shader', id, code }, this.stage);
    this.markDirty();
  }

  /**
   * Put an HTML element over the wall, in front of everything the canvas
   * draws. The element joins the effect layer and can be styled freely;
   * it is shown until removeEffect takes it down.
   */
  setHtmlEffect(id: string, el: HTMLElement): void {
    this.effects.set({ kind: 'html', id, el }, this.stage);
    this.markDirty();
  }

  /** Take an effect off the wall. Nothing happens when it is not there. */
  removeEffect(id: string): void {
    this.effects.remove(id);
    this.markDirty();
  }

  /** List the ids of the effects now on the wall. */
  effectIds(): string[] {
    return this.effects.all.map((e) => e.id);
  }

  /**
   * Whether a card on screen has a shader. Kept as a number so the loop
   * does not walk every card each frame to find out.
   */
  private shadedCount = 0;

  /** Whether a card on screen has a shader that reads `time`. */
  private anyCardAnimates(): boolean {
    return this.shadedCount > 0;
  }

  /** The resolution step the cards were last laid out at. */
  private lastScale = 0;

  /** The clock cards show the time; it changes once a minute. */
  private clockMinute = -1;

  private tickClock(): void {
    const minute = Math.floor(Date.now() / 60000);
    if (minute === this.clockMinute) return;
    this.clockMinute = minute;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const date = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    for (const e of this.elements.values()) {
      const t = e.el.querySelector('.card__clock-time');
      if (!t) continue;
      t.textContent = time;
      e.el.querySelector('.card__clock-date')!.textContent = date;
      e.stale = true;
    }
  }

  // ---- rendering ----

  /**
   * Draw one frame: the pictures under and over the cards, the cards
   * through their shaders, and the shader of the wall. The visible set
   * is walked once; the same list feeds the draws, the geometry updates
   * and the drawn-switch below.
   */
  private render(): void {
    const { ctx, octx, cam, under, over } = this;
    const visible = this.visibleCards();
    this.applyDrawn(visible);
    // After the cards are known, so a clock that just appeared is filled
    // before its picture is taken.
    this.tickClock();
    const layersChanged = this.layersDirty;
    this.layersDirty = false;
    const fx = this.effectFrame();
    // A canvas effect must be in every drawn frame to stay current: a
    // frame is drawn only when something changed or an effect animates,
    // and a still effect costs nothing between (it is not drawn while no
    // frame is drawn at all).
    const canvasFx = this.effects.ofKind('canvas');
    const drawLayers = layersChanged || canvasFx.length > 0;
    if (drawLayers) {
      ctx.clearRect(0, 0, under.width, under.height);
      this.drawTint();
      for (const e of canvasFx) {
        if (e.layer === 'under') e.draw(ctx, fx);
      }
      this.drawGrid();
      this.drawSelection();

      octx.clearRect(0, 0, over.width, over.height);
      this.drawSelection(true);
      this.drawSwitchRing();
      for (const e of canvasFx) {
        if (e.layer === 'over') e.draw(octx, fx);
      }
    }

    // A card the browser has not painted yet has no picture, and is
    // left out until the next paint.
    const cards: CardDraw[] = [];
    const placed = new Set<CardElement>();
    for (const c of visible) {
      if (!c.tex || c.stale) continue;
      const p = cam.worldToScreen(c.x, c.y);
      cards.push({
        tex: c.tex, texW: Math.ceil(c.w), texH: Math.ceil(c.h),
        x: p.x, y: p.y, w: (c.w / c.scale) * cam.zoom, h: (c.h / c.scale) * cam.zoom,
        programs: c.programs,
      });
      // Tell the browser where the card is drawn, so clicks on it reach it.
      const at = `${p.x},${p.y},${cam.zoom},${c.scale}`;
      if (c.placedAt !== at) {
        this.canvas.updateElementGeometry(c.el, {
          canvasTransform: new DOMMatrix().translate(p.x, p.y).scale(cam.zoom / c.scale),
        });
        c.placedAt = at;
        c.placed = true;
      }
      placed.add(c);
    }
    for (const c of this.elements.values()) {
      if (c.placed && !placed.has(c)) {
        this.canvas.clearElementGeometry(c.el);
        c.placed = false;
        c.placedAt = '';
      }
    }

    // A shader effect that does not compile is left out of the frame and
    // its error is reported, but only once per code: a broken effect
    // must not spam the panel, and must not throw inside the paint
    // event, which would kill the whole frame.
    const wallShaders: WebGLProgram[] = [...this.wallPrograms];
    for (const e of this.effects.ofKind('shader')) {
      const program = this.safeEffectProgram(e);
      if (program) wallShaders.push(program);
    }

    this.gl.render({
      under, over,
      // The 2D layers are re-uploaded in drawn frames. A frame drawn
      // only for a canvas effect keeps them from going stale on screen,
      // so the two flags follow drawLayers, not layersChanged alone:
      // with no canvas effect the layers are still uploaded every
      // drawn frame, at the cost of the copy they already paid for.
      underChanged: drawLayers, overChanged: drawLayers,
      fade: this.fade, cards,
      wall: wallShaders,
      time: fx.time,
    });
  }

  /** The state a canvas or shader effect draws with. */
  private effectFrame(): EffectFrame {
    const { cam } = this;
    return {
      vw: cam.vw,
      vh: cam.vh,
      cam: {
        x: cam.x,
        y: cam.y,
        zoom: cam.zoom,
        worldToScreen: (wx, wy) => cam.worldToScreen(wx, wy),
        screenToWorld: (sx, sy) => cam.screenToWorld(sx, sy),
      },
      time: (performance.now() - this.started) / 1000,
    };
  }

  /** The compiled program of a shader effect, keyed by id and code, made once. */
  private effectPrograms = new Map<string, WebGLProgram>();
  /** Shader effects whose compilation failed, with the message shown once. */
  private failedEffectCode = new Map<string, string>();

  private effectProgram(effect: { id: string; code: string }): WebGLProgram {
    // The code is in the key, so a replaced effect compiles again and
    // the old program is dropped instead of leaking.
    const key = `${effect.id}:${effect.code}`;
    let program = this.effectPrograms.get(key);
    if (program) {
      return program;
    }
    for (const [k, p] of this.effectPrograms) {
      if (k.startsWith(`${effect.id}:`)) {
        this.effectPrograms.delete(k);
        this.gl.releaseProgram(p);
      }
    }
    const parts = splitShaders(effect.code);
    // The parts of an effect that holds several shaders are joined with
    // the same separator the text boxes use.
    const result = compileEffect(this.gl.gl, parts.length > 0 ? parts.join('\n---\n') : effect.code);
    if ('error' in result) throw new Error(`the effect does not compile: ${result.error}`);
    program = result.program;
    this.effectPrograms.set(key, program);
    return program;
  }

  /**
   * The same, but a failure is held once and rendered as no effect:
   * the wall keeps running. The code is cleared when the effect's text
   * changes, so a fix retries on its own.
   */
  private safeEffectProgram(effect: { id: string; code: string }): WebGLProgram | null {
    const failedFor = this.failedEffectCode.get(effect.id);
    if (failedFor === effect.code) return null;
    if (failedFor !== undefined) this.failedEffectCode.delete(effect.id);
    try {
      return this.effectProgram(effect);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.failedEffectCode.set(effect.id, effect.code);
      console.warn(`the shader effect "${effect.id}" was left out:`, error);
      return null;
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

    // The lines fade out as a cell shrinks: below about 8 px they only
    // add noise, and past 4 px they are gone.
    const fade = Math.min(1, Math.max(0, (Math.min(CELL_W, CELL_H) * cam.zoom - 4) / 4));
    if (fade <= 0) return;
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(139, 148, 158, ${0.10 * fade})`;
    ctx.beginPath();
    // Corner numbers on screen, from the first one visible to the last.
    // Each line is placed from its own corner, so rounding never adds up.
    const nodeXs: number[] = [];
    const nodeYs: number[] = [];
    for (let i = Math.ceil(tl.x / CELL_W); i * CELL_W <= br.x; i++) {
      const sx = Math.round(cam.worldToScreen(i * CELL_W, 0).x) + 0.5;
      nodeXs.push(sx);
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, cam.vh);
    }
    for (let j = Math.ceil(tl.y / CELL_H); j * CELL_H <= br.y; j++) {
      const sy = Math.round(cam.worldToScreen(0, j * CELL_H).y) + 0.5;
      nodeYs.push(sy);
      ctx.moveTo(0, sy);
      ctx.lineTo(cam.vw, sy);
    }
    ctx.stroke();

    // A dot on every crossing the lines make, so the grid reads as
    // places, not paper. The dots go with the lines' fade, and are only
    // cheap enough while there are few of them on screen.
    const step = Math.max(CELL_W, CELL_H) * cam.zoom;
    if (step > 26) {
      ctx.fillStyle = `rgba(139, 148, 158, ${0.22 * fade})`;
      const d = step > 80 ? 2 : 1.5;
      for (const sx of nodeXs) {
        for (const sy of nodeYs) {
          ctx.fillRect(sx - d / 2, sy - d / 2, d, d);
        }
      }
    }
  }

  /**
   * The selected cells. Drawn twice: first a fill under the cards, then
   * (with `frame`) the outline and the size, over them. The two draws go
   * to different pictures, so the frame is taken from the over picture. Cells that a card
   * covers are marked, because putting HTML there replaces that card.
   */
  private drawSelection(frame = false): void {
    const s = this.selection;
    if (!s) return;
    // The fill lies under the cards; the marks, outline and tag over them.
    const ctx = frame ? this.octx : this.ctx;
    const { cam } = this;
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
      const sw = (c.w / c.scale) * cam.zoom;
      const sh = (c.h / c.scale) * cam.zoom;
      const onScreen =
        sw >= 1 && sh >= 1 &&
        p.x + sw >= 0 && p.y + sh >= 0 && p.x <= cam.vw && p.y <= cam.vh;
      if (onScreen) out.push(c);
    }
    return out;
  }

  /**
   * Only the cards about to be drawn take clicks. Chrome
   * leaves a card's click area where it was last drawn, so a card that
   * has left the screen has to be switched off, or it would still take
   * clicks where it used to be. `visible` is the list the frame was
   * built from, so nothing is walked again.
   */
  private applyDrawn(visible: CardElement[]): void {
    const drawnSet = new Set(visible);
    let shaded = 0;
    let freshClock = false;
    for (const entry of this.elements.values()) {
      const drawn = drawnSet.has(entry);
      if (drawn !== entry.drawn) {
        freshClock = true; // a new card is filled by its clock
        entry.el.classList.toggle('is-drawn', drawn);
        entry.drawn = drawn;
      }
      if (drawn && entry.animates) shaded++;
    }
    this.shadedCount = shaded;
    if (freshClock) this.clockMinute = -1;
  }

  /** Ring that fills while the user keeps zooming towards a switch. */
  private drawSwitchRing(): void {
    const p = this.spaces.progress;
    if (p <= 0) return;
    const ctx = this.octx;
    const { cam } = this;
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
