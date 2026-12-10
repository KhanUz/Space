export type { CodeBox } from './codebox';
import { codebox } from './codebox';
import { InvitePop, type InviteActions } from './invites';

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
    // Enter in name or PIN signs in: the shorter path of the two.
    for (const input of [this.nameInput, this.pinInput]) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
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

export class Dock {
  readonly el: HTMLElement;
  /** The feed-mode pill: "campus news · live | demo" at the dock's left. */
  readonly status: HTMLButtonElement;
  readonly account: AccountPop;
  readonly invitePop: InvitePop;
  private admin: AdminPop;
  private add: DockPop;
  private code: DockPop;
  private pops: DockPop[];

  constructor(
    /** The two space buttons; the wall binds them, the dock lights them. */
    private space: { public: HTMLButtonElement; private: HTMLButtonElement },
    private onHelp: () => void,
    /** When a popover opens, so the wall can refresh its fields. */
    onOpenPop: () => void = () => {},
    /** Register/login/logout for the account popover. */
    accountActions: AccountActions = { register: async () => 'the server is not reachable', login: async () => 'the server is not reachable', logout: () => {} },
    /** Report moderation, for a signed-in admin. */
    adminActions?: AdminActions,
    /** Groups: create, join by code, fly to the grid. */
    inviteActions?: InviteActions,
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
    this.account = new AccountPop(accountActions);
    this.admin = new AdminPop(adminActions ?? { openReports: async () => [], setHidden: async () => false });
    this.invitePop = new InvitePop(inviteActions ?? {
      createGroup: async () => ({ error: 'the server is not reachable' }),
      acceptInvite: async () => ({ error: 'the server is not reachable' }),
      flyTo: () => {},
    });
    const help = document.createElement('button');
    help.type = 'button';
    help.className = 'dock__item dock__item--quiet';
    help.textContent = 'help';
    help.title = 'what the gestures are — H';

    this.el.append(this.status, seg, this.add.button, this.code.button, this.account.button, this.invitePop.button, this.admin.button, help);
    this.pops = [this.add, this.code];
    // The popovers live in the document, above the dock (see hud.css).
    document.body.append(...this.pops.map((p) => p.pop), this.account.pop, this.admin.pop, this.invitePop.pop);

    // One popover open at a time; a second press closes it again.
    for (const item of this.pops) {
      item.button.addEventListener('click', () => {
        const was = item.open;
        this.closeAll();
        item.open = !was;
      });
    }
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
      if (this.pops.some((p) => p.pop.contains(e.target as Node))) return;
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
        <li><span class="welcome__key">middle-drag</span> pick the cells to fill <span class="welcome__zh">中键框选</span></li>
        <li><span class="welcome__key">left-click</span> a cell for add · view · delete <span class="welcome__zh">点击格子添加 · 查看 · 删除</span></li>
        <li><span class="welcome__key">keep zooming</span> through the edge to switch walls <span class="welcome__zh">一直缩放穿过边界即可切换墙面</span></li>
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
