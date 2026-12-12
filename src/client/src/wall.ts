import { Camera, isControl } from './grid/camera';
import { SpatialIndex, cellAt, type Entity } from './grid/spatial';
import { CELL_W, CELL_H } from '../../shared/coords';
import { Spaces } from './grid/spaces';
import { Dock, ModeSwitch } from './ui/hud';
import {
  loadPrivateLayout, savePrivateLayout, defaultPrivateLayout, moveCard, stretchCard,
  cardRecordToLayout,
  setCardCode, freeSpot,
  onPrivateLayoutSaved,
  type LayoutCard,
  type CardEdges,
} from './grid/layouts';
import {
  rectHull, rectLabel, singleCell, placeHtml, touchesCard, type CellRect,
} from './grid/selection';
import { cardClassName, cardMarkup, clockFace } from './cards/render';
import { sanitizeHtml } from './cards/sanitize';
import { splitShaders, compileEffect, shaderAnimates, shaderReacts, loadWallShader, saveWallShader } from './grid/shaders';
import { resolveSettings, onSpaceSettingsSaved, type SpaceSettings } from './grid/spaces';
import { WallGL, type CardDraw } from './grid/gl';
import { EffectManager, type EffectFrame } from './grid/effects';
import { ServerLink, objectToStrings, type SchedulePayload } from './server';
import type { CardRecord } from '../../shared/cards.ts';
import { editWindow, type EditWindow, type EditWindowProblem } from './ui/editwindow';
import { codePanel, type CodePanel } from './ui/codepanel';
import { setTemplates, currentTemplates, onTemplatesSaved, type CardTemplate } from './cards/templates';
import { showModalDismissing } from './ui/dialog';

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
  /** Whether the card's shader reads the pointer or a click, as animates does. */
  reacts: boolean;
  /** Whether the browser was told where the card is drawn. */
  placed: boolean;
  /** The last position told to the browser, to skip calls that repeat it. */
  placedAt: string;
}

/** localStorage flag: the welcome overlay was dismissed. */
const SEEN_KEY = 'todaywall.welcomed';

/** localStorage key: the wall's mode, 'edit' or 'view'. */
const MODE_KEY = 'todaywall.mode';

/**
 * The wall opens in view mode: a wall is read until its owner says
 * otherwise. An edit mode saved on the last visit is honoured, but
 * only for the account that saved it — the key carries the account
 * id, so a second user opening on the same machine is not dropped
 * into someone else's edit session.
 */
function savedEdit(who: string): boolean {
  try {
    return localStorage.getItem(`${MODE_KEY}:${who}`) === 'edit';
  } catch {
    return false;
  }
}

/** Remember this account's edit wish; view forgets it. */
function saveEdit(who: string, edit: boolean): void {
  try {
    if (edit) localStorage.setItem(`${MODE_KEY}:${who}`, 'edit');
    else localStorage.removeItem(`${MODE_KEY}:${who}`);
  } catch {
    /* non-fatal */
  }
}

/** Who keeps the mode: the signed-in account, or the shared guest. */
function modeOwner(userId: string | undefined): string {
  return userId ?? 'guest';
}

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
  /** Whether the wall's shader reads the pointer or a click. */
  private wallReacts = false;
  private privateCards: LayoutCard[];
  /** The public wall: the server's cards, and nothing of the app's own. Empty until the server answers. */
  private publicCards: LayoutCard[] = [];

  /**
   * The cards of the wall being shown. Editing reads and writes this,
   * so the same gestures work on either wall — the public one answers
   * to its admin alone (the server refuses anyone else's writes).
   */
  private get hereCards(): LayoutCard[] {
    return this.spaces.current === 'private' ? this.privateCards : this.publicCards;
  }

  private set hereCards(cards: LayoutCard[]) {
    if (this.spaces.current === 'private') this.privateCards = cards;
    else this.publicCards = cards;
  }

  /** Who the wall shown answers to: the admin may edit the public wall. */
  private get mayEditHere(): boolean {
    return this.spaces.current === 'private' || this.server.state.user?.isAdmin === true;
  }
  private hover: string | null = null;
  /**
   * The pointer and the last click, in the screen uv of the canvas
   * ((0, 0) top-left, (1, 1) bottom-right), fed to shaders as pointer,
   * click and clickAge. Both rest at the centre until the pointer first
   * moves; clickAge stays huge until the first press.
   */
  private pointerUv = { x: 0.5, y: 0.5 };
  private clickUv = { x: 0.5, y: 0.5 };
  private clickAt = -1e9;
  /** When the pointer was last seen moving, so its frames can stop. */
  private pointerMovedAt = 0;
  private dragging: { id: string; offCx: number; offCy: number } | null = null;
  /**
   * A card being resized by one of its edges or corners: the pointer
   * dragging it, and the edges that follow the pointer.
   */
  private resizing: { id: string; pointerId: number; edges: CardEdges } | null = null;
  /** The cells chosen on the private wall: where "put HTML" puts it. */
  private selection: CellRect | null = null;
  /**
   * A selection being dragged out with the middle button: the pointer
   * dragging it, and what the press took — the card under the pointer,
   * whole, or the one cell there if it was empty.
   */
  private marquee: { pointerId: number; home: CellRect } | null = null;
  /**
   * How far the largest card on the wall extends, in world units. A
   * card is found by the cell of its top-left corner, so this is how
   * far past the viewport a card can start and still reach into it
   * (see visibleCards).
   */
  private reach = { x: 0, y: 0 };
  /**
   * The mode the wall answers in: edit, everything; view, nothing but
   * pan and zoom. Picked on the mode switch at the top left and kept
   * across reloads, so a wall set out as a poster stays one.
   * so a wall set out as a poster stays one.
   */
  private mode: 'edit' | 'view' = 'edit';
  private server = new ServerLink();
  /** The dock: the pill and its popovers. */
  private dock!: Dock;
  /** The mode switch at the top left: edit, or a read-only view. */
  private modeSwitch!: ModeSwitch;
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

    // The mode toggle rides the dock: one pill that flips edit/view.
    // Built before the dock, so litDock can light it before any frame.
    this.modeSwitch = new ModeSwitch({
      setMode: (mode) => this.setMode(mode),
    });

    // Input is taken on the stage, which contains the canvas and the card
    // layer, so cards behave the same on both paths.
    this.cam = new Camera(canvas, () => {
      this.markDirty();
    }, this.stage);
    this.spaces = new Spaces(this.cam, () => this.onSpaceChange());
    // The private wall is for registered users: the guard refuses the
    // space for the signed-out, and the wall turns the refusal into a
    // toast that says what to do.
    this.spaces.guard = (space) =>
      space === 'private' && this.server.state.user === null
        ? 'the private wall is for signed-in users: sign in from the dock first'
        : null;
    this.cam.onUserZoom = (dir) => this.spaces.userZoom(dir);
    this.privateCards = loadPrivateLayout();
    // The guest set as it stands now: what sign-out restores, so two
    // accounts and a guest on one machine each keep their own wall.
    // That is right when the page opens as a guest. When it opens
    // signed in, the browser holds that account's wall, and the first
    // syncAccount (see `opening`) replaces this with the standard set.
    this.guestProfile = {
      'layout.private': JSON.stringify(this.privateCards),
      templates: JSON.stringify(currentTemplates()),
      'shader.public': JSON.stringify(loadWallShader('public') ?? null),
      'shader.private': JSON.stringify(loadWallShader('private') ?? null),
      'space.settings': JSON.stringify(this.spaces.settings),
    };
    // Every save the wall makes rides to the signed-in account's shelf.
    this.attachPrefHooks();
    // The wall answers read-first: view mode until its owner says
    // edit. The saved wish of the account that signs in is honoured
    // when the session comes back (syncAccount).
    this.mode = 'view';
    this.stage.classList.add('is-viewing');
    // The server is the source of truth for the public wall; joining is
    // fire and forget, and the wall stays empty until it answers.
    this.attachServer();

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
    // The welcome overlay on first run; the dock's help reopens it.
    {
      let seen = false;
      try { seen = localStorage.getItem(SEEN_KEY) === '1'; } catch { /* private mode */ }
      if (!seen) this.showWelcome();
    }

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
   * The account whose customizations the wall is holding, or null for
   * the shared guest set. When it changes (a sign-in, a sign-out) the
   * wall swaps what it holds: the old account's set is saved to its
   * shelf in the database, the new account's is taken down and applied.
   * That is why two accounts on one machine no longer read each other's
   * walls: the browser keeps only whoever is signed in, the database
   * keeps every account's own.
   */
  private prefsOwner: string | null = null;
  /** The guest set: what sign-out restores. The standard set once the page is known to have opened signed in. */
  private guestProfile: Record<string, string> | null = null;
  /**
   * True until the wall has taken the session it opened with (the
   * first syncAccount, from attachServer). What the browser holds
   * until then is the cache of whoever was last on screen, so it is
   * that account's to keep, never a guest's or the next account's.
   */
  private opening = true;
  /** Debounce timers for pushes to the signed-in account's shelf. */
  private prefPushTimers = new Map<string, number>();

  /**
   * The standard set: the wall as it is before anyone changes it. An
   * account with nothing saved starts from it, and a browser that
   * opened signed in hands it to the guest on sign-out.
   */
  private baseProfile(): Record<string, string> {
    return {
      'layout.private': JSON.stringify(defaultPrivateLayout()),
      templates: JSON.stringify([]),
      'shader.public': JSON.stringify(null),
      'shader.private': JSON.stringify(null),
      'space.settings': JSON.stringify(resolveSettings({})),
    };
  }

  /** What the wall holds now, as the five shelf values. */
  private captureProfile(): Record<string, string> {
    return {
      'layout.private': JSON.stringify(loadPrivateLayout()),
      templates: JSON.stringify(currentTemplates()),
      'shader.public': JSON.stringify(loadWallShader('public') ?? null),
      'shader.private': JSON.stringify(loadWallShader('private') ?? null),
      'space.settings': JSON.stringify(this.spaces.settings),
    };
  }

  /** Adopt a shelf: the account's saved customizations become the wall's. */
  private applyProfile(prefs: Record<string, string>): void {
    const take = <T,>(key: string, vet: (v: unknown) => T | null): T | null => {
      const raw = prefs[key];
      if (typeof raw !== 'string' || raw === '') return null;
      try {
        const parsed: unknown = JSON.parse(raw);
        return vet(parsed);
      } catch {
        return null;
      }
    };
    // No cards saved means the standard wall, as it does when the
    // browser's own copy is read (loadPrivateLayout).
    const cards = take('layout.private', (v) =>
      Array.isArray(v) && v.every((c) => c && typeof c === 'object' && typeof (c as LayoutCard).id === 'string')
        ? (v.length > 0 ? (v as LayoutCard[]) : defaultPrivateLayout()) : null);
    if (cards) {
      // Local cards only (the demo cards a server room added ride their
      // own snapshot), written through the usual save path so the
      // browser's cache follows.
      const local = cards.filter((c) => !c.remote);
      savePrivateLayout(local);
      this.privateCards = local;
      if (this.spaces.current === 'private') this.rebuildIndex();
    }
    const templates = take('templates', (v) =>
      Array.isArray(v) && v.every((t) => t && typeof t === 'object' && typeof (t as CardTemplate).id === 'string' && typeof (t as CardTemplate).code === 'string')
        ? (v as CardTemplate[]) : null);
    if (templates) setTemplates(templates);
    for (const space of ['public', 'private'] as const) {
      // A shader the set carries is applied even when it is none: the
      // account removed it, and the one on screen, which was another
      // holder's, goes with it.
      const raw = prefs[`shader.${space}`];
      if (typeof raw !== 'string' || raw === '') continue;
      let code: string | null;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed === null) code = null;
        else if (typeof parsed === 'string') code = parsed;
        else continue;
      } catch {
        continue;
      }
      saveWallShader(space, code);
      // The shader of the wall on screen must be recompiled now, or it
      // would keep running the one from before the swap until a switch.
      if (this.spaces.current === space) this.setWallShader(code, false, space);
    }
    const settings = take('space.settings', (v) =>
      v && typeof v === 'object' ? resolveSettings(v as Partial<SpaceSettings>) : null);
    if (settings) this.spaces.replace(settings);
  }

  /** Push one value to the signed-in account's shelf, debounced per key. */
  private schedulePrefPush(key: string): void {
    if (this.prefsOwner === null) return; // guest work stays in the browser only
    const held = this.prefPushTimers.get(key);
    if (held !== undefined) clearTimeout(held);
    this.prefPushTimers.set(key, window.setTimeout(() => {
      this.prefPushTimers.delete(key);
      void this.server.savePref(key, this.captureProfile()[key]);
    }, 900) as unknown as number);
  }

  /** Save everything held to an account's shelf at once, no debounce. */
  private flushProfileTo(userId: string): void {
    for (const timer of this.prefPushTimers.values()) clearTimeout(timer);
    this.prefPushTimers.clear();
    for (const [key, value] of Object.entries(this.captureProfile())) {
      void this.server.savePrefAs(userId, key, value);
    }
  }

  /**
   * Wire the wall's save paths to the shelf: every customization the
   * user changes is written to localStorage as before (the offline
   * cache) and, signed in, pushed to their account in the database.
   */
  private attachPrefHooks(): void {
    onPrivateLayoutSaved(() => this.schedulePrefPush('layout.private'));
    onTemplatesSaved(() => this.schedulePrefPush('templates'));
    onSpaceSettingsSaved(() => this.schedulePrefPush('space.settings'));
    // The wall shader is saved through setWallShader, which pushes
    // itself when its `save` argument is true.
  }

  /** The dock's account button mirrors the session state. */
  private syncAccount(): void {
    const user = this.server.state.user;
    this.dock.showAccount(user?.displayName ?? null);
    this.dock.showAdmin(user?.isAdmin === true);
    // The shelf swap: only when the account actually changed, so the
    // regular syncs the dock asks for stay cheap.
    const uid = user?.id ?? null;
    if (uid !== this.prefsOwner) {
      // The first of these is for the session the page opened with.
      // The flag is read now, before anything waits on the server.
      const opening = this.opening;
      this.opening = false;
      const previous = this.prefsOwner;
      this.prefsOwner = uid;
      if (previous !== null && uid !== null) {
        // A straight switch between two signed-in accounts: the wall's
        // set goes to the account that is leaving, under its remembered
        // token (the cookie now names the other account). The flush of
        // a sign-out has already happened in the dock, while that
        // session still stood.
        this.flushProfileTo(previous);
      }
      void (async () => {
        if (uid === null) {
          // Signed out: the guest set the page booted with comes back.
          if (this.guestProfile) this.applyProfile(this.guestProfile);
          return;
        }
        // Signed in: the account's shelf is the truth.
        const prefs = await this.server.prefs();
        if (this.prefsOwner !== uid) return; // the account changed again meanwhile
        if (opening) {
          // The page opened with this session, so the wall the browser
          // holds is this account's own last one, or the guest set: an
          // empty shelf keeps it. It is not the guest's: a guest who
          // signs out of this page starts from the standard set.
          this.guestProfile = this.baseProfile();
          if (Object.keys(prefs).length > 0) this.applyProfile(prefs);
          return;
        }
        // Signed in from the dock. The wall starts from the standard
        // set and the account's shelf goes on top, so an account with
        // nothing saved gets the standard wall. Never what was on
        // screen: that was the guest's or another account's.
        this.applyProfile({ ...this.baseProfile(), ...prefs });
      })();
    }
    // The dock's mode toggle follows too: signing in as the admin
    // unlocks edit on the public wall; signing out greys it again.
    this.litDock();
    // A signed-out user cannot stay on the private wall: the session
    // ended (a logout or it lapsed), so the wall goes back to public.
    if (user === null && this.spaces.current === 'private') {
      this.spaces.goTo('public');
      return;
    }
    // An edit mode this account saved on a last visit is honoured now
    // that the session has come back. (Cannot be set before: the mode
    // needs to know whose wall it opens, and view is the default.)
    if (this.mode === 'view' && savedEdit(modeOwner(user?.id))) {
      this.setEditable();
    }
  }

  /** Enter edit mode the way setMode does, without saving again. */
  private setEditable(): void {
    this.mode = 'edit';
    this.stage.classList.remove('is-viewing');
    this.cam.locked = false;
  }

  /**
   * Reach the server once at boot: hydrate the public wall from the
   * snapshot, join the public room and apply live card events as they
   * arrive. The server is the source of truth for the public wall; the
   * private wall stays local until accounts can own it.
   */
  private attachServer(): void {
    void (async () => {
      const ok = await this.server.connect();
      if (!ok) {
        // No session is taken now: the dock is the only way in.
        this.opening = false;
        this.dock.showFeed('away');
        return;
      }
      this.server.joinPublic();
      // The feed pill: what the server announced about the news source.
      void this.server.health().then((h) => this.dock.showFeed(h.news ?? 'demo'));
      this.syncAccount();
      const snap = await this.server.snapshot();
      if (snap) {
        // An empty public wall on the server is an empty wall here too.
        this.publicCards = snap.cards.map(cardRecordToLayout);
        if (this.spaces.current !== 'private') this.rebuildIndex();
      }
      // Campus news for the news cards that only the server can fill.
      const news = await this.server.newsFeed();
      if (news.length > 0) this.applyNewsFeed(news);
      // The private weather widget follows the server's poller too.
      void this.server.weatherFeed().then((w) => {
        if (w) this.applyWeatherFeed(w);
      });
      // News and weather refresh while the wall is open.
      this.server.onFeedEvent((source, payload) => {
        if (source === 'weather') this.applyWeatherFeed(payload as Record<string, string>);
        if (source === 'bingyan.news') this.applyNewsFeed(payload as Array<Record<string, string>>);
        if (source.startsWith('schedule:')) this.applyScheduleFeed(payload as SchedulePayload);
      });
      // The timetable: today's lessons for the signed-in viewer.
      void this.server.scheduleFeed().then((s) => {
        if (s) this.applyScheduleFeed(s);
      });
      this.server.onCardEvent({
        created: (card) => this.applyRemoteCard(card, 'created'),
        updated: (card) => this.applyRemoteCard(card, 'updated'),
        deleted: ({ id }) => this.removeRemoteCard(id),
        expired: ({ ids }) => ids.forEach((id) => this.removeRemoteCard(id)),
      });
    })();
  }

  /** A card the server says exists now: insert or replace in the public wall. */
  private applyRemoteCard(card: CardRecord, mode: 'created' | 'updated'): void {
    if (this.spaces.current === 'private') {
      // Not the wall on screen; store and let a switch show it.
      const cards = this.publicCards.filter((c) => c.id !== card.id);
      cards.push(cardRecordToLayout(card));
      this.publicCards = cards;
      return;
    }
    const rest = this.publicCards.filter((c) => c.id !== card.id);
    this.publicCards = [...rest, cardRecordToLayout(card)];
    void mode;
    this.rebuildIndex();
  }

  private removeRemoteCard(id: string): void {
    if (!this.publicCards.some((c) => c.id === id)) return;
    this.publicCards = this.publicCards.filter((c) => c.id !== id);
    if (this.spaces.current !== 'private') this.rebuildIndex();
  }

  /** The server's weather lands in the weather widget of either wall. */
  private applyWeatherFeed(w: Record<string, string>): void {
    const apply = (card: LayoutCard): boolean => {
      if (card.kind !== 'widget' || card.id !== 'p-weather') return false;
      const data = card.data ?? {};
      card.data = {
        ...data,
        theme: w.sky === 'rain' || w.sky === 'snow' ? 'rain' : 'sunny',
        value: w.temperature ?? data.value,
        lines: `${w.sky ?? ''}\nWind ${w.wind ?? ''}`,
      };
      return true;
    };
    const privateHit = this.privateCards.some(apply);
    const publicHit = this.publicCards.some(apply);
    if (privateHit || publicHit) this.rebuildIndex();
  }

  /**
   * Fly to a group's shared wall: the camera centres on the grid the
   * server placed midway between the members' homes, and the cards of
   * the group come with the next snapshot round.
   */
  private flyToGrid(gridId: string): void {
    void (async () => {
      const snap = await this.server.snapshot();
      const grid = snap?.grids.find((g) => g.id === gridId);
      this.dock.closeAll();
      if (grid) {
        const cx = (grid.originX + grid.w / 2) * CELL_W;
        const cy = (grid.originY + grid.h / 2) * CELL_H;
        this.cam.flyTo(cx, cy, 1, 600);
      } else {
        // Not visible (or the snapshot lagged): the demo toast explains.
        this.toast('the group wall is not on the snapshot yet');
      }
    })();
  }

  /**
   * Today's timetable lands in the classes widget of my wall: its rows
   * are "time|course|room", and the row whose time equals data.now
   * renders as the one in progress. The slot values also carry the
   * watermark of where they came from.
   */
  private applyScheduleFeed(s: SchedulePayload): void {
    // Demo mode: the server has no key, so its empty day must not wipe
    // the placeholder rows a visitor sees on my wall.
    if (s.mode === 'demo') return;
    const lessons = s.lessons ?? [];
    const rows = lessons.map((l) => `${l.time}|${l.course}|${l.room}`);
    // Which row is live: the last lesson whose start has passed.
    const minute = () => new Date().toTimeString().slice(0, 5);
    const now = () => {
      const t = minute();
      let live = '';
      for (const l of lessons) {
        if (l.time <= t) live = l.time;
        else break;
      }
      return live;
    };
    const apply = (card: LayoutCard) => {
      if (card.kind !== 'widget' || card.data?.look !== 'classes') return;
      card.data = {
        ...card.data,
        title: s.week ? `Teaching week ${s.week}` : 'Timetable',
        lines: rows.join('\n'),
        now: now(),
      };
    };
    this.privateCards.forEach(apply);
    const empty = rows.length === 0;
    this.toast(empty ? 'timetable: nothing scheduled today' : `timetable: ${rows.length} lessons today`);
    this.rebuildIndex();
    void minute;
  }

  /** Put the campus news feed into the news cards of the public wall. */
  private applyNewsFeed(news: Array<Record<string, string>>): void {
    const slots = this.publicCards.filter((c) => c.kind === 'news');
    // A wall with no news card gets a row of them: one block of free
    // cells, so the row is side by side and lies on no other card. On a
    // wall that is empty altogether the row sits where the wall opens.
    const fresh = this.publicCards.length === 0;
    const row = slots.length === 0 ? freeSpot(this.publicCards, Math.min(4, news.length), 1) : null;
    news.slice(0, Math.max(slots.length, 4)).forEach((item, i) => {
      const slot = slots[i % Math.max(1, slots.length)];
      if (!slot) {
        this.publicCards.push({
          id: `news-${item.id ?? i}`,
          kind: 'news',
          label: 'news',
          cx: row ? row.x + i - (fresh ? Math.floor(row.w / 2) : 0) : -6 - i * 2,
          cy: row ? row.y : -2,
          wCells: 1,
          hCells: 1,
          data: {
            source: item.source ?? 'Bingyan',
            time: item.time ?? '',
            title: item.title ?? '',
            body: item.body ?? '',
          },
          remote: true,
        });
        return;
      }
      slot.data = { ...slot.data, source: item.source ?? 'Bingyan', time: item.time ?? '', title: item.title ?? '', body: item.body ?? '' };
      slot.remote = true;
    });
    if (this.spaces.current !== 'private') this.rebuildIndex();
  }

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
      this.spaces.current === 'private' ? this.privateCards : this.publicCards;
    this.blocks = cards.map((card) => ({
      id: card.id, cx: card.cx, cy: card.cy, card,
    }));
    this.index = new SpatialIndex<Block>();
    for (const b of this.blocks) this.index.insert(b);
    this.reach = this.blocks.reduce(
      (far, b) => ({
        x: Math.max(far.x, b.card.wCells * CELL_W),
        y: Math.max(far.y, b.card.hCells * CELL_H),
      }),
      { x: 0, y: 0 },
    );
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
      const markup = cardMarkup(card, `cw-${card.id}`);
      const className = cardClassName(card);
      let entry = this.elements.get(card.id);
      if (!entry) {
        const el = document.createElement('div');
        // Chrome draws only children of the canvas that carry this.
        el.setAttribute('drawable', '');
        el.className = className;
        // The card's own id scopes the <style> blocks its HTML carries,
        // so a card's CSS cannot reach past the card (sanitize.ts).
        el.id = `cw-${card.id}`;
        el.innerHTML = `<div class="card__inner">${markup}</div>`;
        this.canvas.append(el);
        entry = {
          el, markup, className, x: 0, y: 0, w: 0, h: 0, drawn: false,
          stale: true, scale: 1, programs: [], shaderCode: '', animates: false, reacts: false,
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
        entry.reacts = shaderReacts(code);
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
    // A refused switch left a reason: say it, and stay on this wall.
    if (this.spaces.refusal) {
      this.toast(this.spaces.refusal);
      this.spaces.refusal = null;
      return;
    }
    this.dragging = null;
    this.resizing = null;
    // A selection of the wall just left says nothing about the wall shown now.
    this.marquee = null;
    this.closeCellMenu();
    this.setSelection(null);
    this.cam.locked = false;
    this.setHover(null);
    this.stage.style.cursor = 'default';
    this.fade = 1;
    this.rebuildIndex();
    // What edit means follows the wall shown: the public wall answers
    // to its admin alone, so anyone else reading it after editing
    // their own wall is put back to view. The wish itself is kept.
    if (this.mode === 'edit' && !this.mayEditHere) {
      this.mode = 'view';
    }
    // The admin who asked for edit here gets it (their saved wish says
    // so through syncAccount when the session returns; on a switch the
    // door is already open, so nothing to do beyond the switch above).
    const wallShader = loadWallShader(this.spaces.current);
    this.setWallShader(wallShader, false);
    this.litDock();
  }

  /** The dock mirrors the space shown, and the mode it answers in. */
  private litDock(): void {
    this.dock.litSpace(this.spaces.current);
    // The wall shown answers where its editor is: the private wall to
    // its owner, the public wall to the platform admin.
    this.modeSwitch.sync(this.mode, this.mayEditHere);
    // The stage class carries the mode to the CSS: no grab cursors or
    // drawn affordances on a wall that cannot be changed.
    this.stage.classList.toggle('is-viewing', this.mode === 'view');
  }

  /** The mode the top-left switch set. Edit brings the tools back. */
  private setMode(mode: 'edit' | 'view'): void {
    if (mode === this.mode) return;
    this.mode = mode;
    saveEdit(modeOwner(this.server.state.user?.id), mode === 'edit');
    // A mode switch ends any gesture halfway through it.
    this.dragging = null;
    this.resizing = null;
    this.marquee = null;
    this.closeCellMenu();
    this.setSelection(null);
    this.cam.locked = false;
    // The cursor is not recomputed in view mode, so a grip's cursor
    // must not outlive the mode that showed it.
    this.stage.style.cursor = 'default';
    this.litDock();
    this.showReadout();
    this.toast(mode === 'view' ? 'view mode: the wall is a poster' : 'edit mode: the wall answers');
  }

  /**
   * Give a wall a shader. The text is compiled at once, so a shader
   * that does not compile is refused with the compiler's message and
   * the wall keeps the shader it had. The shader is for `space`, which
   * is the wall shown unless said otherwise: the code panel writes the
   * shader of my wall from wherever it is opened, and that wall takes
   * it up when it is shown (onSpaceChange).
   */
  private setWallShader(code: string | null, save: boolean, space: string = this.spaces.current): { error?: string } {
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
    const kept = programs.length > 0 ? code : null;
    if (space === this.spaces.current) {
      for (const p of this.wallPrograms) this.gl.releaseProgram(p);
      this.wallPrograms = programs;
      this.wallShaderCode = kept;
      this.wallAnimates = shaderAnimates(code ?? '');
      this.wallReacts = shaderReacts(code ?? '');
      this.markDirty();
    } else {
      // Only the check was wanted: no card is drawn with these.
      for (const p of programs) this.gl.releaseProgram(p);
    }
    if (save) {
      saveWallShader(space, kept);
      this.schedulePrefPush(`shader.${space}`);
    }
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

    // Where the pointer is on the canvas, in its own pixels.
    const local = (ev: { clientX: number; clientY: number }) => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };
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

    // The grips are a thin strip along each edge of a card, and the
    // squares where two strips meet at a corner. The strip is thin, so
    // the rest of the card is left to drag the card by. It is measured
    // in screen pixels, so it is as wide at any zoom, and it is never
    // wider than a third of the card: a small card keeps a middle.
    const strip = window.matchMedia('(pointer: coarse)').matches ? 16 : 6;
    const handleAt = (p: { x: number; y: number }): { card: LayoutCard; edges: CardEdges } | null => {
      if (!this.mayEditHere || this.mode === 'view') return null;
      const { zoom } = this.cam;
      for (const { card } of this.blocks) {
        const at = this.cam.worldToScreen(card.cx * CELL_W, card.cy * CELL_H);
        const w = card.wCells * CELL_W * zoom;
        const h = card.hCells * CELL_H * zoom;
        if (p.x < at.x || p.x > at.x + w || p.y < at.y || p.y > at.y + h) continue;
        const gx = Math.min(strip, w / 3);
        const gy = Math.min(strip, h / 3);
        const edges: CardEdges = {
          left: p.x < at.x + gx,
          right: p.x > at.x + w - gx,
          top: p.y < at.y + gy,
          bottom: p.y > at.y + h - gy,
        };
        return edges.left || edges.right || edges.top || edges.bottom ? { card, edges } : null;
      }
      return null;
    };
    // The cursor over a grip says which way it pulls.
    const cursorFor = (e: CardEdges): string => {
      const across = e.left || e.right;
      const down = e.top || e.bottom;
      if (across && down) return e.left === e.top ? 'nwse-resize' : 'nesw-resize';
      return across ? 'ew-resize' : 'ns-resize';
    };

    stage.addEventListener('pointermove', (e) => {
      // The pointer's place is read before anything else, so a shader
      // that reacts to it is fed even in view mode and mid-pan.
      const rect = this.canvas.getBoundingClientRect();
      this.pointerUv = {
        x: (e.clientX - rect.left) / Math.max(rect.width, 1),
        y: (e.clientY - rect.top) / Math.max(rect.height, 1),
      };
      this.pointerMovedAt = performance.now();
      // A poster does not answer: no selection, no hover, no drag cursor.
      // (Pan still works, because the camera path never reads the mode.)
      if (this.mode === 'view') return;
      if (this.marquee?.pointerId === e.pointerId) {
        // The selection reaches from what the press took to the cell
        // under the pointer, and as far as the pointer goes.
        const c = cellOf(e);
        this.setSelection(rectHull(this.marquee.home, singleCell(c.x, c.y)));
        return;
      }
      if (this.dragging) {
        const c = cellOf(e);
        const next = moveCard(
          this.hereCards, this.dragging.id,
          c.x - this.dragging.offCx, c.y - this.dragging.offCy,
        );
        if (next !== this.hereCards) {
          this.hereCards = next;
          if (this.spaces.current === 'private') savePrivateLayout(next);
          this.rebuildIndex();
        }
        return;
      }
      if (this.resizing?.pointerId === e.pointerId) {
        // The dragged edges follow the pointer from cell to cell and the
        // others stay. The card is laid out and drawn again at every
        // size on the way, and the outline around it follows.
        const { id, edges } = this.resizing;
        const next = stretchCard(this.hereCards, id, edges, cellOf(e));
        if (next !== this.hereCards) {
          this.hereCards = next;
          if (this.spaces.current === 'private') savePrivateLayout(next);
          this.rebuildIndex();
          const card = next.find((c) => c.id === id)!;
          this.setSelection({ x: card.cx, y: card.cy, w: card.wCells, h: card.hCells });
        }
        return;
      }
      if (e.buttons !== 0) return; // panning
      const grip = handleAt(local(e));
      const block = grip ? null : blockAt(cellOf(e));
      this.setHover(grip?.card.id ?? block?.card.id ?? null);
      // An edge or corner reads as the grip it is; the rest of a card
      // as something to grab.
      stage.style.cursor = grip
        ? cursorFor(grip.edges)
        : block
          ? 'grab'
          : 'default';
    });

    // Where the pointer went down. A press that then moved is a pan, a
    // card drag or a selection, and must not also count as a click on a cell.
    let downAt: { x: number; y: number; button: number } | null = null;

    // Capture keeps a gesture running while the pointer leaves the stage.
    // A synthetic or already-ended pointer has none to capture, which is
    // fine: the gesture lives in the state set above, not in the capture.
    const hold = (id: number) => {
      try { stage.setPointerCapture(id); } catch { /* no active pointer */ }
    };
    const letGo = (id: number) => {
      try { stage.releasePointerCapture(id); } catch { /* not captured */ }
    };

    // A left press on a card is a drag in the making; if it ends without
    // having moved, it was a click, and the edit panel opens on the
    // card. (`moved` is the same test the click handler below applies.)
    let downCardId: string | null = null;

    stage.addEventListener('pointerdown', (e) => {
      downAt = { x: e.clientX, y: e.clientY, button: e.button };
      // The press is where a click shader reads its rings from; the uv
      // is read before anything may refuse the press.
      const rect = this.canvas.getBoundingClientRect();
      this.clickUv = {
        x: (e.clientX - rect.left) / Math.max(rect.width, 1),
        y: (e.clientY - rect.top) / Math.max(rect.height, 1),
      };
      this.clickAt = performance.now();
      // The camera pans with the left button, so a press on a control
      // inside a card is left to the control. A middle-drag selects.
      // A wall this viewer cannot edit is a poster: nothing is taken.
      if (!this.mayEditHere || this.mode === 'view') { downCardId = null; return; }
      if (e.button === 1) {
        e.preventDefault();
        downCardId = null;
        // The press selects then and there: the card under the pointer,
        // whole, or the one cell there if it is empty. A drag grows that
        // selection to follow the pointer.
        const c = cellOf(e);
        const pressed = blockAt(c)?.card;
        const home: CellRect = pressed
          ? { x: pressed.cx, y: pressed.cy, w: pressed.wCells, h: pressed.hCells }
          : singleCell(c.x, c.y);
        this.marquee = { pointerId: e.pointerId, home };
        this.setSelection(home);
        hold(e.pointerId);
        return;
      }
      if (e.button !== 0 || isControl(e.target)) { downCardId = null; return; }
      const grip = handleAt(local(e));
      // An edge or corner resizes the card; anywhere else on it drags it.
      if (grip) {
        e.preventDefault();
        downCardId = null;
        this.resizing = { id: grip.card.id, pointerId: e.pointerId, edges: grip.edges };
        // The outline and its size tag follow the card through the drag.
        this.setSelection({
          x: grip.card.cx, y: grip.card.cy, w: grip.card.wCells, h: grip.card.hCells,
        });
        this.cam.locked = true; // the card changes shape, not the view
        stage.style.cursor = cursorFor(grip.edges);
        hold(e.pointerId);
        return;
      }
      const c = cellOf(e);
      const block = blockAt(c);
      if (!block) { downCardId = null; return; }
      const { card } = block;
      downCardId = card.id;
      this.dragging = { id: card.id, offCx: c.x - card.cx, offCy: c.y - card.cy };
      this.cam.locked = true; // the card moves, not the camera
      hold(e.pointerId);
    });

    const endMarquee = (e: PointerEvent) => {
      if (this.marquee?.pointerId !== e.pointerId) return;
      this.marquee = null;
      letGo(e.pointerId);
    };
    stage.addEventListener('pointerup', endMarquee);
    stage.addEventListener('pointercancel', endMarquee);
    // A second finger turns the drag into a pinch, which ends the selection.
    stage.addEventListener('touchstart', (e) => {
      if (e.touches.length > 1 && this.marquee) {
        const { pointerId } = this.marquee;
        this.marquee = null;
        letGo(pointerId);
      }
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.dragging) return;
      // A card that came from the server carries its new cell there
      // when the drag ends, so every viewer sees it move.
      if (this.spaces.current !== 'private') {
        const card = this.hereCards.find((c) => c.id === this.dragging!.id);
        if (card?.remote) void this.server.patchCard(card.id, { cx: card.cx, cy: card.cy });
      }
      this.dragging = null;
      this.cam.locked = false;
      letGo(e.pointerId);
      this.markDirty();
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    // A resize drag ends the same way a move drag does.
    const endResize = (e: PointerEvent) => {
      if (this.resizing?.pointerId !== e.pointerId) return;
      letGo(e.pointerId);
      this.endResize();
    };
    stage.addEventListener('pointerup', endResize);
    stage.addEventListener('pointercancel', endResize);

    // Cards change size only by a drag at their sides (endResize, and
    // stretchCard under it): no double-click growth, which kept the
    // top-left while the pointer may have meant any corner.

    // What the menu (a right click's) works on: a right click inside the
    // selection already on the wall keeps that selection — a new card
    // fills it whole; any other one takes the cell under the pointer, or
    // the whole card there. The card under the pointer is what view and
    // delete aim at, and what edit edits.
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

    // A left click that stayed in place is a click on the wall. On a
    // card it opens the edit panel on that card; on an empty cell it
    // clears any selection made with the middle button, which is the
    // button that picks cells. A press that moved anywhere was a pan,
    // a card drag or a selection, and answers nothing here.
    stage.addEventListener('click', (e) => {
      const moved = downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4;
      const button = downAt?.button;
      const cardId = downCardId;
      downAt = null;
      downCardId = null;
      if (moved || button !== 0) return;
      if (!this.mayEditHere || this.mode === 'view') return;
      if (cardId) {
        const card = this.hereCards.find((c) => c.id === cardId) ?? null;
        if (card) {
          // The same handover the menu's edit takes: the card is edited
          // where it lies, with the wall's shader for the whole-wall page.
          this.editWin.show(
            { card, rect: { x: card.cx, y: card.cy, w: card.wCells, h: card.hCells } },
            this.wallShaderCode ?? '',
          );
          return;
        }
      }
      this.setSelection(null);
    });

    // A right click opens the menu at the pointer, and the browser's
    // own menu is kept out of the canvas. A right click on a
    // control inside a card keeps the native menu (a link is still a
    // link), and one on the menu itself changes nothing. A wall in view
    // mode is a poster, and its menu offers the one thing a poster can
    // do, `view`, over a card; a right click on an empty cell keeps the
    // native menu there.
    stage.addEventListener('contextmenu', (e) => {
      if (this.menu && this.menu.contains(e.target as Node)) {
        e.preventDefault();
        return;
      }
      if (isControl(e.target)) return;
      // A poster (view mode) changes nothing, and without the view action
      // its menu would be empty: the native menu stays there.
      if (this.mode === 'view') return;
      const c = cellOf(e);
      const { rect, block } = menuTarget(c);
      e.preventDefault();
      this.setSelection(rect);
      this.openCellMenu(rect, block?.card ?? null, e.clientX, e.clientY);
    });

    // Escape drops the menu first, then the selection. The edit window
    // answers Escape itself and keeps the selection it was opened on.
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.editWin.el.open) return;
      if (this.closeCellMenu()) return;
      this.setSelection(null);
    });

    // A click or scroll anywhere outside the menu closes it.
    window.addEventListener('pointerdown', (e) => {
      if (!this.menu || this.menu.contains(e.target as Node)) return;
      this.closeCellMenu();
    });
    window.addEventListener('blur', () => {
      this.closeCellMenu();
      if (this.resizing) this.endResize();
    });
    // A double-click grows the card that was clicked; a menu left open
    // over it would work on a stale rectangle, so it goes.
    stage.addEventListener('dblclick', () => this.closeCellMenu());
    // A selection of the wall just left says nothing about the wall
    // shown now, and neither does its menu. The wall closes it in the
    // space-change path itself (see onSpaceChange).
  }

  /** The drag along an edge or corner is over: the card keeps its new size. */
  private endResize(): void {
    const card = this.resizing && this.hereCards.find((c) => c.id === this.resizing!.id);
    this.resizing = null;
    this.cam.locked = false;
    // A card that came from the server carries its new size there when
    // the drag ends; the shape it took last is what is sent.
    if (card?.remote) {
      void this.server.patchCard(card.id, { wCells: card.wCells, hCells: card.hCells });
    }
    // The outline was the drag's, so the resized card now stands on its
    // own, and its cells are not left as a target for putting HTML.
    this.setSelection(null);
    this.markDirty();
    if (card) this.toast(`${card.label} is now ${card.wCells} × ${card.hCells}`);
  }

  /**
   * The menu a right click on the private wall opens, over the stage so
   * it can never be captured by the canvas's painting. `edit` opens the
   * edit window: on the cells of the rectangle when they are empty,
   * which adds a card there, and on the card under the click, which it
   * edits where it is. Over a card there are `view` and `delete` too. A
   * wall in view mode is a poster: its menu has `view` alone, over a
   * card, since nothing else can be done there. A card is made larger
   * or smaller by dragging an edge or a corner of it, not from here.
   */
  private menu: HTMLElement | null = null;

  /** The edit window, opened by the menu's `edit` (see editwindow.ts). */
  private editWin!: EditWindow;

  /** The panel the dock's templates item opens (codepanel.ts). */
  private codePanel!: CodePanel;

  /** Close the cell menu; true when there was one to close. */
  private closeCellMenu(): boolean {
    if (!this.menu) return false;
    this.menu.remove();
    this.menu = null;
    return true;
  }

  /**
   * The menu for a rectangle of the wall: `edit` in edit mode, and what
   * the card under the click can ask for.
   */
  private openCellMenu(
    rect: CellRect,
    card: LayoutCard | null,
    x: number,
    y: number,
  ): void {
    this.closeCellMenu();
    const menu = document.createElement('div');
    menu.className = 'cell-menu';
    // Empty cells can take a new card; anything under the click can be
    // edited or cleared. Both can be true for a selection over several
    // cards and one empty cell.
    const occupied = card !== null;
    // A poster, a wall in view mode, changes nothing, and with the view
    // action gone from the app a card on one offers nothing either: no
    // menu at all on a poster.
    if (this.mode === 'view') return;
    const actions: string[] = [
      // On empty cells a new card takes the whole rect (the cells picked
      // with the middle button), and on a card the window edits that
      // card.
      '<button type="button" class="cell-menu__edit" data-act="edit">edit</button>',
    ];
    if (occupied) {
      actions.push('<button type="button" class="cell-menu__act" data-act="delete">delete</button>');
    }
    menu.innerHTML = actions.join('');
    // edit: the window works on what the menu was opened on — the card
    // under the click, which it edits where that card is, or else the
    // rectangle, which a new card fills. Both are handed over here,
    // before anything can change the selection. The click is kept from
    // the stage, which would clear the selection it just made: the
    // cells stay marked while the window is open.
    const edit = menu.querySelector<HTMLButtonElement>('[data-act="edit"]');
    edit?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeCellMenu();
      // The shader of the wall shown goes with it, for the window's
      // whole-wall page.
      this.editWin.show(card
        ? { card, rect: { x: card.cx, y: card.cy, w: card.wCells, h: card.hCells } }
        : { card: null, rect }, this.wallShaderCode ?? '');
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

  /** Remove every card that covers any cell of the rectangle.
   * Cards that came from the server are deleted there instead of only
   * locally, so every viewer loses them together. */
  private deleteArea(rect: CellRect): void {
    const gone = this.hereCards.filter((c) => touchesCard(rect, c));
    if (gone.length === 0) return;
    const kept = this.hereCards.filter((c) => !touchesCard(rect, c));
    this.hereCards = kept;
    for (const card of gone) {
      if (card.remote) void this.server.deleteCard(card.id);
    }
    if (this.spaces.current === 'private') {
      savePrivateLayout(this.privateCards.filter((c) => !c.remote || kept.includes(c)));
    }
    this.rebuildIndex();
    // The area was cleared, so the selection goes with it.
    this.setSelection(null);
    this.toast('cleared');
  }

  /** Choose the cells the HTML goes into; null for none. */
  private setSelection(rect: CellRect | null): void {
    const same = rect && this.selection &&
      rect.x === this.selection.x && rect.y === this.selection.y &&
      rect.w === this.selection.w && rect.h === this.selection.h;
    if (same) return;
    this.selection = rect;
    this.showReadout();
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
    // The dock: the pill and its popovers. The space buttons are
    // created here so the wall can bind their clicks before the dock
    // takes them and lights the wall shown. Their ids are the ones the
    // checks bind to.
    const spaceButtons = {
      public: document.createElement('button'),
      private: document.createElement('button'),
    };
    spaceButtons.public.type = 'button';
    spaceButtons.private.type = 'button';
    spaceButtons.public.id = 'hud-public';
    spaceButtons.private.id = 'hud-private';
    spaceButtons.public.textContent = 'public';
    spaceButtons.private.textContent = 'my wall';
    spaceButtons.public.addEventListener('click', () => this.spaces.goTo('public'));
    spaceButtons.private.addEventListener('click', () => this.spaces.goTo('private'));

    this.dock = new Dock(spaceButtons, () => this.showWelcome(), {
      register: async (username, pin, displayName) => {
        const res = await this.server.register({ username, pin, displayName });
        this.syncAccount();
        return 'error' in res ? res.error : null;
      },
      login: async (username, pin) => {
        const res = await this.server.login({ username, pin });
        this.syncAccount();
        return 'error' in res ? res.error : null;
      },
      logout: () => {
        // The account's shelf is written while its session still stands:
        // logout drops the cookie and the session with it, and a flush
        // sent afterwards would arrive as nobody.
        if (this.prefsOwner !== null) this.flushProfileTo(this.prefsOwner);
        void this.server.logout().then(() => this.syncAccount());
      },
    }, {
      openReports: () => this.server.openReports(),
      setHidden: (cardId, hidden) => this.server.setHidden(cardId, hidden),
    }, {
      createGroup: async (name) => {
        const res = await this.server.createGroup(name);
        if ('error' in res) return res;
        // The group grid can only be seen after the poller's snapshot
        // knows it: joining it means joining the room too.
        this.server.joinGrids([res.gridId]);
        return res;
      },
      acceptInvite: async (code) => {
        const res = await this.server.acceptInvite(code);
        if ('error' in res) return res;
        this.server.joinGrids([res.gridId]);
        return res;
      },
      flyTo: (gridId) => this.flyToGrid(gridId),
    }, {
      openCode: () => this.codePanel.show('templates'),
    }, {
      openVisual: () => this.codePanel.show('wall'),
    }, this.modeSwitch.el);
    document.body.append(this.dock.el);
    // The window the menu's "edit" opens (editwindow.ts). It is built
    // once, and shown for what the menu was opened on: a card to edit,
    // or cells for a new card. It is also where the shader of the whole
    // wall is written.
    this.editWin = editWindow({
      code: (at, html, css, shaders) => at.card
        ? this.editCodedCard(at.card, html, css, shaders)
        : this.addCodedCard(at.rect, html, css, shaders),
      wallShader: (code) => {
        const result = this.setWallShader(code, true);
        if ('error' in result) return result.error ?? 'the shader does not compile';
        this.toast(code === null ? 'wall shader removed' : 'wall shader applied');
        return null;
      },
    });
    // The panel the dock's templates item opens (codepanel.ts). It is
    // built once too. Its shaders are for my wall, whichever wall is
    // shown when it opens.
    this.codePanel = codePanel({
      cards: () => this.hereCards,
      selection: () => this.selection,
      wallShader: () => loadWallShader('private') ?? '',
      cardShader: (cardId, code) => this.setCardShader(cardId, code),
      setWallShader: (code) => {
        const result = this.setWallShader(code, true, 'private');
        return 'error' in result ? `not applied, the shader does not compile:\n${result.error ?? ''}` : null;
      },
      addFromTemplate: (template) => this.addFromTemplate(template.name, template.code, template.css),
    });

    this.litDock();
    this.showReadout();
  }

  /**
   * The welcome overlay: what this is and the gestures. Shown on first
   * run (the flag survives reloads) and again from the dock's help.
   */
  private showWelcome(): void {
    // One at a time: help can be pressed again while the hints are open.
    if (document.getElementById('welcome')) return;
    const el = document.createElement('dialog');
    el.id = 'welcome';
    el.innerHTML = `
      <div class="welcome__card">
        <h1>Today Wall</h1>
        <p>a spatial wall for campus life — news on the public wall, your own wall one zoom away</p>
        <ul class="welcome__hints">
          <li><span class="welcome__key">drag</span> pan the wall</li>
          <li><span class="welcome__key">scroll</span> zoom in and out</li>
          <li><span class="welcome__key">middle-click</span> select a card, or a cell if it is empty</li>
          <li><span class="welcome__key">middle-drag</span> pick the cells to fill</li>
          <li><span class="welcome__key">right-click</span> a card or a cell for edit · view · delete</li>
          <li><span class="welcome__key">keep zooming</span> through the edge to switch walls</li>
        </ul>
        <button type="button" class="hud-primary welcome__start">start</button>
      </div>`;
    const close = (markSeen: boolean) => {
      el.classList.add('is-gone');
      el.close();
      el.remove();
      // The flag is only set on Start, so a visitor who looked away
      // still sees the hints once.
      if (!markSeen) return;
      try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* private mode */ }
    };
    el.querySelector('.welcome__start')!.addEventListener('click', () => close(true));
    // Esc or the mobile back gesture close it too, without marking seen,
    // and so does a click outside the card (dialog.ts).
    el.addEventListener('close', () => {
      el.remove();
    });
    document.body.appendChild(el);
    showModalDismissing(el, () => close(false));
  }

  /** Text of the readout at the top left: the wall shown, and the cells selected last. */
  private showReadout(): void {
    const s = this.mode === 'edit' ? this.selection : null;
    this.hud.textContent =
      `${this.spaces.current === 'private' ? 'my wall' : 'public wall'}` +
      `${this.mode === 'view' ? ' · view' : ''} · ` +
      (s ? `${rectLabel(s)} at (${s.x}, ${s.y})` : 'nothing selected');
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

  /**
   * Put code the user wrote into a rectangle of the wall shown as one
   * card, and give the wall its place back. `html` is already limited
   * to the allowlist (see sanitize.ts). `shaders` replaces those of the
   * card, or takes them off when it is empty; left out, they stay as
   * they are. Signed in, the card also lands on the server, so other
   * group members see it; the local copy stays as the offline fallback.
   */
  private putHtmlIn(rect: CellRect, html: string, css?: string, shaders?: string): LayoutCard | null {
    let placed = placeHtml(this.hereCards, rect, html);
    // The card that fills the rectangle now: the one placeHtml made, or
    // the one it refilled because the rectangle lies inside it.
    const card = placed.find((c) => touchesCard(rect, c)) ?? null;
    if (card && (css !== undefined || shaders !== undefined)) {
      placed = placed.map((c) => (c === card ? {
        ...c,
        css: css !== undefined ? css || undefined : c.css,
        shaders: shaders !== undefined ? shaders || undefined : c.shaders,
      } : c));
    }
    this.hereCards = placed;
    if (this.spaces.current === 'private') savePrivateLayout(placed);
    if (this.server.state.user && card && html.trim() !== '' && this.spaces.current !== 'private') {
      void this.server.createCard({
        cx: card.cx, cy: card.cy, wCells: card.wCells, hCells: card.hCells,
        kind: 'note', payload: objectToStrings(card.data ?? {}), html, css, shaders,
      }).then((created) => {
        // The server has the card, with its own id: stand it where the
        // temporary one was, so later edits and drags reach it there.
        if (!created) return;
        const cards = this.publicCards.filter(
          (c) => c.id !== card.id && !(c.cx === created.cx && c.cy === created.cy &&
            c.wCells === created.wCells && c.hCells === created.hCells && c.html),
        );
        cards.push(cardRecordToLayout(created));
        this.publicCards = cards;
        this.rebuildIndex();
      });
    }
    this.rebuildIndex();
    return card;
  }

  /**
   * Check the code written for a card before anything on the wall
   * changes, so a mistake leaves the wall as it was. The HTML comes
   * back limited to the allowlist (see sanitize.ts) once every shader
   * compiles on the GPU; otherwise the message for the box it is about
   * does, saying the card was not added or not saved.
   */
  private checkedCode(
    html: string, shaders: string, doing: 'added' | 'saved',
  ): string | Omit<EditWindowProblem, 'box'> & { box: 'html' | 'shaders' } {
    const clean = sanitizeHtml(html);
    if (html.trim() !== '' && !clean.trim()) {
      return {
        box: 'html',
        message: 'none of that HTML can be shown: headings, paragraphs, lists, divs, spans and images can',
      };
    }
    const problem = shaders === '' ? null : this.shaderProblem(shaders);
    if (problem !== null) {
      return { box: 'shaders', message: `not ${doing}, a shader does not compile:\n${problem}` };
    }
    return clean;
  }

  /**
   * Add a card written in the edit window to a rectangle of my wall:
   * the HTML and the canvas code are what it shows, and the shaders,
   * when there are any, change how it is drawn. What comes back is the
   * box a message is about and the message, or null once the card is
   * on the wall.
   */
  private addCodedCard(rect: CellRect, html: string, css: string, shaders: string): EditWindowProblem | null {
    if (!this.mayEditHere || this.mode === 'view') {
      return { box: 'html', message: 'this wall answers to its admin alone: nothing can be added here' };
    }
    // A shader only changes how a card is drawn, so a new card needs
    // something of its own to show.
    if (html.trim() === '') {
      return {
        box: 'html',
        message: 'write some HTML for the card first: a shader only changes how a card is drawn',
      };
    }
    const checked = this.checkedCode(html, shaders, 'added');
    if (typeof checked !== 'string') return checked;
    const card = this.putHtmlIn(rect, checked, css, shaders);
    if (card) this.toast(`card added at (${card.cx}, ${card.cy})`);
    return null;
  }

  /**
   * Save the code written for a card in the edit window. With HTML, the
   * card shows that in place of its built-in look. With none, a built-in
   * card keeps its look and only takes the shaders, which come off when
   * the box is empty. The card stays where it is, at its size; nothing
   * is added. What comes back is as for adding.
   */
  private editCodedCard(card: LayoutCard, html: string, css: string, shaders: string): EditWindowProblem | null {
    if (!this.mayEditHere || this.mode === 'view') {
      return { box: 'html', message: 'this wall answers to its admin alone: nothing can be changed here' };
    }
    // The card as it is on the wall now, found by its id.
    const now = this.hereCards.find((c) => c.id === card.id);
    if (!now) return { box: 'html', message: 'that card is no longer on the wall' };
    // A card that shows code of the user's own is what that code says,
    // so it cannot be left without any; a built-in card can.
    if (html.trim() === '' && now.html) {
      return {
        box: 'html',
        message: 'this card is what its code says: write some below, or pick a template above',
      };
    }
    const checked = this.checkedCode(html, shaders, 'saved');
    if (typeof checked !== 'string') return checked;
    this.hereCards = setCardCode(this.hereCards, card.id, checked, css, shaders);
    if (this.spaces.current === 'private') savePrivateLayout(this.privateCards);
    else if (card.remote) {
      void this.server.patchCard(card.id, { html: checked || null, css: css || null, shaders: shaders || null });
    }
    this.rebuildIndex();
    this.toast(`card saved at (${now.cx}, ${now.cy})`);
    return null;
  }

  /**
   * Give a card of my wall the shader written for it in the code panel
   * (codepanel.ts). An empty code takes the card's shader off. What
   * comes back is the message that says why it was not saved, and null
   * once it is.
   */
  private setCardShader(cardId: string, code: string): string | null {
    if (this.mode === 'view') return 'switch to edit mode first: nothing can be changed here';
    const now = this.hereCards.find((c) => c.id === cardId);
    if (!now) return 'that card is no longer on the wall';
    if (code.trim() !== '') {
      const problem = this.shaderProblem(code);
      if (problem !== null) return `not saved, the shader does not compile:\n${problem}`;
    }
    this.hereCards = this.hereCards.map(
      (c) => (c.id === cardId ? { ...c, shaders: code.trim() || undefined } : c),
    );
    if (this.spaces.current === 'private') savePrivateLayout(this.privateCards);
    else if (now.remote) void this.server.patchCard(cardId, { shaders: code.trim() || null });
    this.rebuildIndex();
    return null;
  }

  /**
   * Add a card to my wall from a template, from the code panel. It
   * fills the cells selected when they are empty; otherwise it takes
   * the first place where a card two cells wide lies on nothing, and
   * one cell where there is none. What comes back is the message that
   * says why it was not added, and null once it is on the wall.
   */
  private addFromTemplate(name: string, code: string, css?: string): string | null {
    if (this.mode === 'view') return 'switch to edit mode first: nothing can be added here';
    const html = sanitizeHtml(code);
    const selected = this.selection;
    const empty = selected && !this.hereCards.some((c) => touchesCard(selected, c)) ? selected : null;
    const rect = empty ?? freeSpot(this.hereCards, 2, 1) ?? freeSpot(this.hereCards, 1, 1);
    if (!rect) return 'no room for the card was found: select empty cells with the middle button';
    const card = this.putHtmlIn(rect, html, css);
    if (!card) return 'the card was not added';
    this.toast(`${name} added at (${card.cx}, ${card.cy})`);
    return null;
  }

  /**
   * Try every shader in the code on the GPU. The compiler's message for
   * the first that does not compile comes back, or null when they all
   * do. The programs of the trial are dropped: a card gets its own when
   * it is laid out (see compileShaders).
   */
  private shaderProblem(code: string): string | null {
    for (const part of splitShaders(code)) {
      const result = compileEffect(this.gl.gl, part);
      if ('error' in result) return result.error;
      this.gl.releaseProgram(result.program);
    }
    return null;
  }

  private updateHudLive(): void {
    const s = this.spaces;
    // The pill repeats the space and the selection while it is awake.
    // The zoom is drawn by the ring on the wall, not read here.
    const text =
      `${s.current === 'private' ? 'my wall' : 'public wall'}` +
      `${this.mode === 'view' ? ' · view' : ''} · ` +
      (this.mode === 'edit' && this.selection
        ? `${rectLabel(this.selection)} at (${this.selection.x}, ${this.selection.y})`
        : 'no selection');
    if (this.hud.textContent !== text) {
      this.hud.textContent = text;
      this.pokePill();
    }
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
    // A shader that reacts needs frames while the pointer moves (a
    // grace window, so it settles) and while the rings of a click still
    // spread (two seconds); a wall without one is not woken by clicks.
    const nowMs = performance.now();
    const reacts = this.wallReacts || this.reactsCount > 0;
    if (reacts && nowMs - this.pointerMovedAt < 150) this.dirty = true;
    if (reacts && nowMs - this.clickAt < 2000) this.dirty = true;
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
   * Whether a card on screen has a shader that reads `time`, or a
   * canvas that reads the clock. Kept as a number so the loop does not
   * walk every card each frame to find out.
   */
  private shadedCount = 0;
  /** How many drawn cards have a shader that reads the pointer or a click. */
  private reactsCount = 0;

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
    const face = clockFace();
    for (const e of this.elements.values()) {
      const t = e.el.querySelector('.card__clock-time');
      if (!t) continue;
      t.textContent = face.time;
      e.el.querySelector('.card__clock-date')!.textContent = face.date;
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
      ...this.pointerState(),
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

  /** The pointer, click and clickAge state the shaders read, in the canvas uv. */
  private pointerState() {
    return {
      pointer: { ...this.pointerUv },
      click: { ...this.clickUv },
      clickAge: (performance.now() - this.clickAt) / 1000,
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
      // One rectangle for the whole selection: its cells tile it
      // exactly, and a selection of any size costs the same to fill.
      const p = cam.worldToScreen(s.x * CELL_W, s.y * CELL_H);
      ctx.fillStyle = `rgba(${accent}, 0.14)`;
      ctx.fillRect(p.x, p.y, s.w * CELL_W * cam.zoom, s.h * CELL_H * cam.zoom);
      return;
    }

    const tl = cam.worldToScreen(s.x * CELL_W, s.y * CELL_H);
    const w = s.w * CELL_W * cam.zoom;
    const h = s.h * CELL_H * cam.zoom;

    // Cells a card covers, so the user sees what a merge would replace.
    // Not while a card is being resized: its own cells are the outline
    // then, and nothing is being replaced.
    if (warm && !this.resizing) {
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
    // The index keys a card by its top-left cell, so look past the
    // viewport by as far as the largest card on the wall extends: a
    // card can start off-screen and still reach into it.
    const padX = this.reach.x;
    const padY = this.reach.y;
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
    let reacts = 0;
    let freshClock = false;
    for (const entry of this.elements.values()) {
      const drawn = drawnSet.has(entry);
      if (drawn !== entry.drawn) {
        freshClock = true; // a new card is filled by its clock
        entry.el.classList.toggle('is-drawn', drawn);
        entry.drawn = drawn;
      }
      if (drawn && entry.animates) shaded++;
      if (drawn && entry.reacts) reacts++;
    }
    this.shadedCount = shaded;
    this.reactsCount = reacts;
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
