export type { CodeBox } from './codebox';
import { codebox } from './codebox';
import { InvitePop, type InviteActions } from './invites';

// The dock: one floating pill at the bottom of the screen, with the feed
// state, the space switch, the account, the invites, the settings and
// help, and the popovers these open above it.
//
// Cards are not added here. That is what the edit window is for, which
// the cell menu's "edit" opens (editwindow.ts): it holds the built-in
// cards, the shaders and the code boxes. The wall creates the space
// buttons and the dock places them; the dock builds the rest, acting on
// the wall through the handlers it is given.

/** Everything the account popover needs the wall to do. */
export interface AccountActions {
  register(username: string, pin: string, displayName: string): Promise<string | null>;
  login(username: string, pin: string): Promise<string | null>;
  logout(): void;
}

/** An input with the popover field's shape and rules. */
function accountField(placeholder: string, opts: { pattern?: string; type?: string; id: string }): HTMLInputElement {
  const input = document.createElement('input');
  input.type = opts.type ?? 'text';
  input.id = opts.id;
  input.placeholder = placeholder;
  if (opts.pattern) {
    input.pattern = opts.pattern;
    input.required = true;
  }
  input.autocomplete = 'off';
  input.spellcheck = false;
  return input;
}

/** What the admin popover needs the wall to do. */
export interface AdminActions {
  openReports(): Promise<Array<{
    id: string; cardId: string; reason: string; createdAt: string;
    card?: { kind?: string; title?: string; body?: string; hidden?: boolean };
  }>>;
  setHidden(cardId: string, hidden: boolean): Promise<boolean>;
}

/**
 * The admin popover: the open reports with hide/restore per card. The
 * button only shows for a signed-in admin; the wall decides that.
 */
class AdminPop {
  readonly button: HTMLButtonElement;
  readonly pop: HTMLElement;
  private list: HTMLElement;
  private note: HTMLElement;

  constructor(private actions: AdminActions) {
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'dock__item dock__item--quiet';
    this.button.textContent = 'reports';
    this.button.title = 'the cards visitors reported — hide or restore';
    this.button.hidden = true;
    this.button.id = 'dock-admin';

    this.pop = document.createElement('div');
    this.pop.className = 'dock-pop';
    const body = document.createElement('div');
    body.className = 'dock-pop__body admin';
    this.note = document.createElement('p');
    this.note.className = 'account__note';
    this.note.textContent = 'loading…';
    this.list = document.createElement('div');
    this.list.className = 'admin__list';
    body.append(this.note, this.list);
    this.pop.append(body);

    this.button.addEventListener('click', () => void this.refresh());
  }

  refresh(): void {
    void (async () => {
      const reports = await this.actions.openReports();
      this.list.textContent = '';
      if (reports.length === 0) {
        this.note.textContent = 'no open reports';
        return;
      }
      this.note.textContent = `${reports.length} open report${reports.length === 1 ? '' : 's'}`;
      for (const report of reports) {
        const row = document.createElement('div');
        row.className = 'admin__row';
        const what = report.card;
        row.append(
          Object.assign(document.createElement('span'), {
            className: 'admin__what',
            textContent: `${what?.kind ?? 'card'}: ${(what?.title || what?.body || '(no text)').slice(0, 40)}`,
          }),
          Object.assign(document.createElement('span'), {
            className: 'admin__why',
            textContent: `“${report.reason}”`,
          }),
        );
        const act = document.createElement('button');
        act.type = 'button';
        act.className = 'hud-primary admin__act';
        act.textContent = what?.hidden ? 'restore' : 'hide';
        act.addEventListener('click', () => {
          const hide = !(what?.hidden ?? false);
          void this.actions.setHidden(report.cardId, hide).then((ok) => {
            if (ok && what) what.hidden = hide;
            act.textContent = what?.hidden ? 'restore' : 'hide';
            act.classList.toggle('is-done', ok);
          });
        });
        row.append(act);
        this.list.append(row);
      }
    })();
  }
}

/**
 * The account popover: who is on the wall. Anonymous it asks for a name
 * and a PIN (make my wall, or sign in); signed in it shows the display
 * name and a way out. Registering needs the server; the popover itself
 * exists either way so the wall reads the same offline.
 */
class AccountPop {
  readonly button: HTMLButtonElement;
  readonly pop: HTMLElement;
  private nameInput: HTMLInputElement;
  private pinInput: HTMLInputElement;
  private displayNameInput: HTMLInputElement;
  private note: HTMLElement;
  private form: HTMLElement;
  private wanted: HTMLElement;

  constructor(private actions: AccountActions) {
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'dock__item dock__item--quiet';
    this.button.textContent = 'sign in';
    this.button.title = 'register or sign in with a name and a PIN';
    this.button.id = 'dock-account';

    this.pop = document.createElement('div');
    this.pop.className = 'dock-pop';
    const body = document.createElement('div');
    body.className = 'dock-pop__body';

    this.wanted = document.createElement('div');
    this.wanted.className = 'account__wanted';
    this.wanted.hidden = true;

    this.form = document.createElement('div');
    this.form.className = 'account';

    const nameLabel = document.createElement('label');
    nameLabel.className = 'dock-pop__field';
    nameLabel.append('name: ', accountField('jane_doe', { id: 'account-name', pattern: String.raw`[A-Za-z0-9_]{3,20}` }));
    this.nameInput = nameLabel.querySelector('input')!;

    const pinLabel = document.createElement('label');
    pinLabel.className = 'dock-pop__field';
    pinLabel.append('PIN: ', accountField('1234', { id: 'account-pin', pattern: String.raw`\d{4,8}`, type: 'password' }));
    this.pinInput = pinLabel.querySelector('input')!;

    const displayLabel = document.createElement('label');
    displayLabel.className = 'dock-pop__field account__display';
    displayLabel.append('shown as: ', accountField('Jane Doe', { id: 'account-display' }));
    this.displayNameInput = displayLabel.querySelector('input')!;

    const register = document.createElement('button');
    register.type = 'button';
    register.className = 'hud-primary';
    register.textContent = 'make my wall';
    register.id = 'account-register';
    const signIn = document.createElement('button');
    signIn.type = 'button';
    signIn.className = 'hud-primary';
    signIn.textContent = 'sign in';
    signIn.id = 'account-signin';

    this.note = document.createElement('p');
    this.note.className = 'account__note';
    this.note.textContent = 'the PIN becomes a hash on the server; the wall on this browser stays yours either way';
    this.note.id = 'account-note';

    this.form.append(nameLabel, pinLabel, displayLabel, register, signIn, this.note);

    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'hud-primary';
    out.textContent = 'sign out';
    out.id = 'account-signout';
    this.wanted.append(out);

    body.append(this.form, this.wanted);
    this.pop.append(body);

    register.addEventListener('click', () => void this.submit('register'));
    signIn.addEventListener('click', () => void this.submit('login'));
    out.addEventListener('click', () => {
      this.actions.logout();
      this.sync();
    });
    // Enter in name or PIN signs in: the shorter path of the two. The
    // composing check keeps a CJK IME's confirming Enter from signing in
    // mid-composition (keyCode 229 covers Safari's out-of-order event).
    for (const input of [this.nameInput, this.pinInput]) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (e.isComposing || e.keyCode === 229) return;
          void this.submit('login');
        }
      });
    }
  }

  /** One round trip: relay the action and repaint as the answer says. */
  private async submit(kind: 'register' | 'login'): Promise<void> {
    const username = this.nameInput.value.trim();
    const pin = this.pinInput.value;
    const displayName = this.displayNameInput.value.trim() || username;
    this.note.classList.remove('is-error');
    this.note.textContent = kind === 'register' ? 'making the wall…' : 'signing in…';
    const error = kind === 'register'
      ? await this.actions.register(username, pin, displayName)
      : await this.actions.login(username, pin);
    if (error) {
      this.note.classList.add('is-error');
      this.note.textContent = error;
      return;
    }
    // Success: the wall's syncAccount already mirrored the session into
    // this popover; repainting here would wipe it back to anonymous.
  }

  /** Anonymous shows the form; signed in shows the name and the exit. */
  sync(displayName?: string): void {
    const signedIn = Boolean(displayName);
    this.form.hidden = signedIn;
    this.wanted.hidden = !signedIn;
    this.button.textContent = signedIn ? displayName! : 'sign in';
    this.button.classList.toggle('account__signed', signedIn);
    if (!signedIn) {
      this.note.classList.remove('is-error');
      this.note.textContent = 'the PIN becomes a hash on the server; the wall on this browser stays yours either way';
    }
  }
}

/* What the mode toggle needs the wall to do. UsePick keeps the code
 * panel out of it: the toggle only flips the mode. */
export interface ModeActions {
  /** The mode the user picked: the wall applies and keeps it. */
  setMode(mode: 'edit' | 'view'): void;
  /** Show the code panel: shaders for a card or for the wall, and templates for cards. */
  openCode(): void;
  /** Show the code panel straight on the whole-wall shader page. */
  openVisual(): void;
}

/**
 * The mode toggle: one pill on the dock, beside the space segment. A
 * click flips the wall between edit and view — edit is the wall as it
 * is (cards added, dragged, resized, code written); view is the same
 * wall as a poster: pan and zoom, nothing changed. The pill reads the
 * mode the wall is in, and its title says what a click does.
 */
export class ModeSwitch {
  readonly el: HTMLButtonElement;

  /** The mode the pill shows, so a click knows what to flip to. */
  private mode: 'edit' | 'view' = 'view';

  constructor(actions: Pick<ModeActions, 'setMode'>) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'dock__item mode-toggle';
    el.id = 'hud-mode';
    el.textContent = 'view';
    el.title = 'view: a poster that only pans and zooms — click for edit';
    el.addEventListener('click', () => actions.setMode(this.mode === 'edit' ? 'view' : 'edit'));
    this.el = el;
  }

  /**
   * Light the mode the wall is in, and grey the toggle out where it
   * cannot flip: the public wall answers only to its admin, so for
   * everyone else reading it the pill is a label, not a switch.
   */
  sync(mode: 'edit' | 'view', here = true): void {
    this.mode = mode;
    this.el.textContent = mode;
    this.el.disabled = !here && mode === 'view';
    this.el.title = mode === 'edit'
      ? 'edit: the wall answers — add, drag, resize, write code — click for view'
      : here
        ? 'view: a poster that only pans and zooms — click for edit'
        : 'view: this wall answers to its admin alone';
  }
}

export class Dock {
  readonly el: HTMLElement;
  /** The feed-mode pill: "campus news · live | demo" at the dock's left. */
  readonly status: HTMLButtonElement;
  readonly account: AccountPop;
  readonly invitePop: InvitePop;
  private admin: AdminPop;
  /** The templates item: the code panel, straight from the dock. */
  readonly templates: HTMLButtonElement;
  /** The visual item: the whole-wall shader page of the code panel. */
  readonly visual: HTMLButtonElement;

  constructor(
    /** The two space buttons; the wall binds them, the dock lights them. */
    private space: { public: HTMLButtonElement; private: HTMLButtonElement },
    private onHelp: () => void,
    /** Register/login/logout for the account popover. */
    accountActions: AccountActions = { register: async () => 'the server is not reachable', login: async () => 'the server is not reachable', logout: () => {} },
    /** Report moderation, for a signed-in admin. */
    adminActions?: AdminActions,
    /** Groups: create, join by code, fly to the grid. */
    inviteActions?: InviteActions,
    /** The code panel: shaders for a card or for the wall, and templates for cards. */
    codeActions?: Pick<ModeActions, 'openCode'>,
    /** The code panel opened straight on a page: visual takes the wall's shader page. */
    visualActions?: Pick<ModeActions, 'openVisual'>,
    /** The mode toggle pill: the wall's edit/view flip. */
    modeToggle?: HTMLButtonElement,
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

    this.account = new AccountPop(accountActions);
    this.admin = new AdminPop(adminActions ?? { openReports: async () => [], setHidden: async () => false });
    this.invitePop = new InvitePop(inviteActions ?? {
      createGroup: async () => ({ error: 'the server is not reachable' }),
      acceptInvite: async () => ({ error: 'the server is not reachable' }),
      flyTo: () => {},
    });
    this.templates = document.createElement('button');
    this.templates.type = 'button';
    this.templates.className = 'dock__item dock__item--quiet';
    this.templates.id = 'dock-templates';
    this.templates.textContent = 'templates';
    this.templates.title = 'code a card starts from — the code panel opens on its templates page';
    this.templates.addEventListener('click', () => (codeActions ?? { openCode: () => {} }).openCode());
    // The code panel covers the page, so no popover stays open behind it.
    this.templates.addEventListener('click', () => this.closeAll());
    // The visual item: the wall's shader, straight to that page.
    this.visual = document.createElement('button');
    this.visual.type = 'button';
    this.visual.className = 'dock__item dock__item--quiet';
    this.visual.id = 'dock-visual';
    this.visual.textContent = 'visual';
    this.visual.title = 'the shader over my wall: pick one that comes with the app, or write your own';
    this.visual.addEventListener('click', () => (visualActions ?? { openVisual: () => {} }).openVisual());
    this.visual.addEventListener('click', () => this.closeAll());
    const help = document.createElement('button');
    help.type = 'button';
    help.className = 'dock__item dock__item--quiet';
    help.textContent = 'help';
    help.title = 'what the gestures are — H';

    this.el.append(this.status, seg, modeToggle ?? document.createElement('button'), this.account.button, this.invitePop.button, this.templates, this.visual, this.admin.button, help);
    // The popovers live in the document, above the dock (see hud.css).
    document.body.append(this.account.pop, this.admin.pop, this.invitePop.pop);

    // One popover open at a time; a second press closes it again.
    for (const pop of [this.account, this.admin, this.invitePop]) {
      pop.button.addEventListener('click', () => {
        const was = pop.pop.classList.contains('is-open');
        this.closeAll();
        pop.pop.classList.toggle('is-open', !was);
        if (!was && 'onOpen' in pop && typeof pop.onOpen === 'function') pop.onOpen();
      });
    }
    help.addEventListener('click', () => {
      this.closeAll();
      this.onHelp();
    });

    // A press anywhere outside the dock and its popovers closes them.
    window.addEventListener('pointerdown', (e) => {
      if (this.el.contains(e.target as Node)) return;
      if (this.account.pop.contains(e.target as Node)) return;
      if (this.admin.pop.contains(e.target as Node)) return;
      if (this.invitePop.pop.contains(e.target as Node)) return;
      this.closeAll();
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeAll();
        return;
      }
      // While a window has the page (a modal dialog), its own controls
      // take the keys: help would open over it.
      if (document.querySelector('dialog[open]')) return;
      // The shortcut answers only when the user is not writing.
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'h' || e.key === 'H') {
        this.closeAll();
        this.onHelp();
      }
    });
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

  closeAll(): void {
    this.account.pop.classList.remove('is-open');
    this.admin.pop.classList.remove('is-open');
    this.invitePop.pop.classList.remove('is-open');
  }

  /** The account popover mirrors the session: name when signed in. */
  showAccount(displayName: string | null): void {
    this.account.sync(displayName ?? undefined);
  }

  /** The reports button appears for a signed-in admin only. */
  showAdmin(isAdmin: boolean): void {
    this.admin.button.hidden = !isAdmin;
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
        your own wall one zoom away<br />
        <span class="welcome__zh">一面属于校园的空间墙 — 公共墙上是校园动态，
          离你最近的墙就在一屏之外</span></p>
      <ul class="welcome__hints">
        <li><span class="welcome__key">drag</span> pan the wall <span class="welcome__zh">拖动平移</span></li>
        <li><span class="welcome__key">scroll</span> zoom in and out <span class="welcome__zh">滚轮缩放</span></li>
        <li><span class="welcome__key">middle-click</span> select a card, or a cell if it is empty <span class="welcome__zh">中键点选卡片，空格子则选中该格</span></li>
        <li><span class="welcome__key">middle-drag</span> pick the cells to fill <span class="welcome__zh">中键框选</span></li>
        <li><span class="welcome__key">right-click</span> a card or a cell for edit · delete <span class="welcome__zh">右键点击卡片或格子编辑 · 删除</span></li>
        <li><span class="welcome__key">keep zooming</span> through the edge to switch walls <span class="welcome__zh">一直缩放穿过边界即可切换墙面</span></li>
      </ul>
      <button type="button" class="hud-primary welcome__start">start</button>
    </div>`;
  const start = el.querySelector('.welcome__start') as HTMLElement;
  return { el, start };
}

/** A code box with the wall's standard shape: an id that stays put, a
 *  status line, the file loader, and the formatter for its language. */
export function wallCodebox(
  id: string, statusId: string, rows: number, placeholder: string, label: string,
  kind?: 'html' | 'css' | 'glsl',
) {
  return codebox({ id, statusId, rows, placeholder, label, kind });
}
