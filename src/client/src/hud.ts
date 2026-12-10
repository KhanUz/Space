export type { CodeBox } from './codebox';
import { codebox } from './codebox';

// The dock: the wall's whole user interface in one floating pill at the
// bottom of the screen. It replaces the developer panel: the space
// switch, add content and the code boxes live here.
//
// The wall owns every control (it built them before the panel existed);
// the dock supplies the shape around them: the pill, two popovers that
// open above it, the keyboard shortcuts and the rules for when a
// popover closes. The ids the wall and the checks bind to are kept,
// because the elements are the wall's own.

/** One dock button and the popover that opens from it. */
class DockPop {
  readonly button: HTMLButtonElement;
  readonly pop: HTMLElement;

  constructor(
    label: string,
    private hint: string,
    private key: string,
    private onOpened: () => void = () => {},
  ) {
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'dock__item';
    this.button.textContent = label;
    this.button.title = `${hint} — ${key}`;
    this.pop = document.createElement('div');
    this.pop.className = 'dock-pop';
  }

  /** Opening lights the button; the wall is told to refresh its fields. */
  set open(open: boolean) {
    this.button.classList.toggle('is-open', open);
    this.pop.classList.toggle('is-open', open);
    if (open) this.onOpened();
  }

  get open(): boolean {
    return this.pop.classList.contains('is-open');
  }

  /** The title says what it does, or why it is grey. */
  enabled(on: boolean): void {
    this.button.classList.toggle('is-off', !on);
    this.button.title = on ? `${this.hint} — ${this.key}`
      : `${this.hint} (switch to my wall first)`;
  }
}

export class Dock {
  readonly el: HTMLElement;
  /** The feed-mode pill: "campus news · live | demo" at the dock's left. */
  readonly status: HTMLButtonElement;
  private add: DockPop;
  private code: DockPop;
  private pops: DockPop[];

  constructor(
    /** The two space buttons; the wall binds them, the dock lights them. */
    private space: { public: HTMLButtonElement; private: HTMLButtonElement },
    private onHelp: () => void,
    /** When a popover opens, so the wall can refresh its fields. */
    onOpenPop: () => void = () => {},
  ) {
    this.el = document.createElement('div');
    this.el.id = 'dock';

    this.status = document.createElement('button');
    this.status.type = 'button';
    this.status.className = 'dock-feed is-demo';
    this.status.id = 'dock-feed';
    this.status.textContent = 'campus news · demo';
    this.status.title = 'the campus news feed state — served from the Bingyan poller';

    const seg = document.createElement('div');
    seg.className = 'dock-seg';
    seg.append(this.space.public, this.space.private);

    this.add = new DockPop('add', 'add a card', 'A', onOpenPop);
    this.code = new DockPop('code', 'write a shader', 'E', onOpenPop);
    const help = document.createElement('button');
    help.type = 'button';
    help.className = 'dock__item dock__item--quiet';
    help.textContent = 'help';
    help.title = 'what the gestures are — H';

    this.el.append(this.status, seg, this.add.button, this.code.button, help);
    this.pops = [this.add, this.code];
    // The popovers live in the document, above the dock (see hud.css).
    document.body.append(...this.pops.map((p) => p.pop));

    // One popover open at a time; a second press closes it again.
    for (const item of this.pops) {
      item.button.addEventListener('click', () => {
        const was = item.open;
        this.closeAll();
        item.open = !was;
      });
    }
    help.addEventListener('click', () => {
      this.closeAll();
      this.onHelp();
    });

    // A press anywhere outside the dock and its popovers closes them.
    window.addEventListener('pointerdown', (e) => {
      if (this.el.contains(e.target as Node)) return;
      if (this.pops.some((p) => p.pop.contains(e.target as Node))) return;
      this.closeAll();
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeAll();
        return;
      }
      // The shortcuts answer only when the user is not writing.
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'a' || e.key === 'A') this.toggle(this.add);
      if (e.key === 'e' || e.key === 'E') this.toggle(this.code);      if (e.key === 'h' || e.key === 'H') {
        this.closeAll();
        this.onHelp();
      }
    });
  }

  /**
   * Take the wall's controls. The keys are the ids the fields carried in
   * the old panel; the popovers place them in their new order. The wall
   * keeps its own references, so both see the same elements.
   */
  mount(owned: Record<string, HTMLElement>): void {
    // ---- the add popover: selection, size, the HTML box, the palette ----
    const addBody = document.createElement('div');
    addBody.className = 'dock-pop__body';
    const target = document.createElement('div');
    target.className = 'dock-pop__target';
    target.append('selection: ', owned['hud-target']!);
    owned['hud-target']!.hidden = false;
    const size = document.createElement('label');
    size.className = 'dock-pop__field';
    size.append('size (cells): ', owned['hud-cols']!, ' × ', owned['hud-rows']!);
    addBody.append(
      target, size, owned['hud-html']!, owned['hud-put']!, owned['hud-palette']!,
    );
    this.add.pop.append(addBody);

    // ---- the code popover: two tabbed panes of shader code ----
    const codeBody = document.createElement('div');
    codeBody.className = 'dock-pop__body';
    const tabs = document.createElement('div');
    tabs.className = 'dock-tabs';
    for (const name of ['card', 'wall'] as const) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'dock-tabs__tab';
      tab.textContent = name === 'card' ? 'card shader' : 'whole wall';
      tab.dataset.pane = name;
      tab.addEventListener('click', () => this.showPane(name));
      tabs.append(tab);
    }
    const cardPane = document.createElement('div');
    cardPane.className = 'dock-pane';
    cardPane.dataset.pane = 'card';
    cardPane.append(
      owned['hud-card-shader']!, owned['hud-card-row']!, owned['hud-card-note']!,
    );
    const wallPane = document.createElement('div');
    wallPane.className = 'dock-pane';
    wallPane.dataset.pane = 'wall';
    wallPane.append(
      owned['hud-wall-shader']!, owned['hud-wall-row']!, owned['hud-wall-note']!,
    );
    codeBody.append(tabs, cardPane, wallPane);
    this.code.pop.append(codeBody);
    this.showPane('card');
  }

  /** One pane visible at a time, its tab lit. */
  showPane(name: 'card' | 'wall'): void {
    for (const pane of this.code.pop.querySelectorAll<HTMLDivElement>('.dock-pane')) {
      pane.classList.toggle('is-here', pane.dataset.pane === name);
    }
    for (const tab of this.code.pop.querySelectorAll<HTMLButtonElement>('.dock-tabs__tab')) {
      tab.classList.toggle('is-here', tab.dataset.pane === name);
    }
  }

  /** Light the active space in the segment. */
  litSpace(name: 'public' | 'private'): void {
    this.space.public.classList.toggle('is-here', name === 'public');
    this.space.private.classList.toggle('is-here', name === 'private');
  }

  /**
   * The feed pill: "live" when the server polls Bingyan with a key,
   * "demo" when it does not — with a title that says what is missing.
   */
  showFeed(mode: 'live' | 'demo' | 'away'): void {
    this.status.classList.toggle('is-demo', mode !== 'live');
    this.status.textContent = mode === 'live' ? 'campus news · live'
      : mode === 'demo' ? 'campus news · demo'
        : 'campus news · offline';
    this.status.title = mode === 'live'
      ? 'campus news arrives from the Bingyan Open Platform'
      : mode === 'demo'
        ? 'no BINGYAN_API_KEY on the server: the wall runs on demo news until one is set'
        : 'the server is not reachable: the wall runs from this browser only';
  }

  /** Grey or free add and code: they answer on my wall only. */
  enabled(onPrivate: boolean): void {
    for (const item of this.pops) item.enabled(onPrivate);
  }

  /** The wall opens the add popover itself (a palette click, a cell). */
  openAdd(): void {
    this.closeAll();
    this.add.open = true;
  }

  /** Open one popover and close the rest. */
  private toggle(item: DockPop): void {
    const was = item.open;
    this.closeAll();
    item.open = !was;
  }

  closeAll(): void {
    for (const item of this.pops) item.open = false;
  }
}

/**
 * The welcome overlay: what the wall is and which gestures move it.
 * Shown on first run, and again from the dock's help item.
 */
export function welcomeOverlay(): { el: HTMLElement; start: HTMLElement } {
  const el = document.createElement('div');
  el.id = 'welcome';
  el.innerHTML = `
    <div class="welcome__card">
      <h1>Today Wall</h1>
      <p>a spatial wall for campus life — news on the public wall,
        your own wall one zoom away</p>
      <ul class="welcome__hints">
        <li><span class="welcome__key">drag</span> pan the wall</li>
        <li><span class="welcome__key">scroll</span> zoom in and out</li>
        <li><span class="welcome__key">middle-drag</span> pick the cells to fill</li>
        <li><span class="welcome__key">left-click</span> a cell for add · view · delete</li>
        <li><span class="welcome__key">keep zooming</span> through the edge to switch walls</li>
      </ul>
      <button type="button" class="hud-primary welcome__start">start</button>
    </div>`;
  const start = el.querySelector('.welcome__start') as HTMLElement;
  return { el, start };
}

/** A code box with the wall's standard shape: an id that stays put, a
 *  status line and the file loader. */
export function wallCodebox(
  id: string, statusId: string, rows: number, placeholder: string, label: string,
) {
  return codebox({ id, statusId, rows, placeholder, label });
}
