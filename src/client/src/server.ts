// The server link: REST for snapshots and writes, Socket.IO for live
// updates. The wall asks here instead of localStorage when the server is
// reachable; every failure falls back silently so the wall keeps working
// offline (README "where the data lives").

import { io, type Socket } from 'socket.io-client';
import type { CardRecord, GridRecord } from '../../shared/cards.ts';

/** One open report as the admin panel lists it. */
export interface AdminReport {
  id: string;
  cardId: string;
  reason: string;
  createdAt: string;
  card?: { kind?: string; title?: string; body?: string; hidden?: boolean };
}

/** The timetable feed the wall renders into the classes widget. */
export interface SchedulePayload {  ok: boolean;
  date: string;
  weekday?: number;
  week?: number;
  inTerm: boolean;
  lessons: Array<{ time: string; endTime: string; course: string; room: string }>;
  fetchedAt?: string;
  cached?: boolean;
  /** 'demo' when the server has no key and the payload is a placeholder. */
  mode?: 'demo';
}

export interface ServerState {
  connected: boolean;
  user: {
    id: string;
    username: string;
    displayName: string;
    gridId?: string;
    isAdmin?: boolean;
  } | null;
  /** Feeds for the status pill: what the server last served. */
  news: Array<Record<string, string>>;
}

type Listener = () => void;

/** Payload values must be strings for the CardRecord contract. */
export function objectToStrings(data: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined || v === null) continue;
    out[k] = String(v);
  }
  return out;
}

export class ServerLink {
  private socket: Socket | null = null;
  state: ServerState = { connected: false, user: null, news: [] };
  /**
   * The session token seen for each account, kept so a shelf write can
   * still be sent as that account after the cookie has moved on (a
   * sign-out flushing the wall back before the guest set returns).
   */
  private tokens = new Map<string, string>();
  private listeners = new Set<Listener>();
  /** Grid rooms joined so far; re-joined on every (re)connect. */
  private rooms = new Set<string>(['grid:public']);
  /** Card event handlers, re-attached whenever a socket is opened. */
  private cardHandlers: {
    created?: (card: CardRecord) => void;
    updated?: (card: CardRecord) => void;
    deleted?: (e: { id: string; gridId: string }) => void;
    expired?: (e: { ids: string[] }) => void;
  } | null = null;
  onChange(fn: Listener): void {
    this.listeners.add(fn);
  }

  private tell(): void {
    for (const fn of this.listeners) fn();
  }

  /** Try the server once at boot: who am I, and is it there?
   * True when the server answered, so the caller may hydrate from it. */
  async connect(): Promise<boolean> {
    try {
      const res = await fetch('/api/health', { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return false;
    } catch {
      return false; // offline: the wall stays on localStorage
    }

    this.openSocket();
    try {
      const me = await fetch('/api/me').then((r) => r.json()) as {
        user: ServerState['user'];
      };
      this.state.user = me.user ?? null;
    } catch {
      /* anonymous is fine */
    }
    // A test run (?e2e) has no hands to sign in with: it wants a
    // session for the private wall it edits, so it registers a fixed
    // account here, once, and signs in when the name is taken. With no
    // server at hand (a bare preview or the dev server without one), the
    // runner still needs in: a local-only session, known to this page
    // alone, stands in — the ?e2e key is what opens it, and a build
    // serving users never sees that key.
    if (this.state.user === null && window.location.search.includes('e2e')) {
      const reg = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'e2e_runner', pin: '1234', displayName: 'E2E Runner' }),
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { user?: ServerState['user'] } | null;
      if (reg?.user) {
        this.state.user = reg.user;
      } else {
        const log = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: 'e2e_runner', pin: '1234' }),
        }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { user?: ServerState['user'] } | null;
        this.state.user = log?.user ?? { id: 'e2e-local', username: 'e2e_runner', displayName: 'E2E Runner' };
      }
    }
    this.tell();
    return true;
  }

  /** Tear the socket down and open a new one: the session cookie
   * changed (a sign-in or a sign-out), and rooms and listeners ride
   * the socket, so the fresh one needs them re-attached. The connect
   * handler re-joins the remembered rooms; the server binds the new
   * cookie to it at the handshake. */
  private reopen(): void {
    this.socket?.disconnect();
    this.openSocket();
  }

  private openSocket(): void {
    this.socket = io({ transports: ['websocket', 'polling'] });
    this.socket.on('connect', () => {
      this.state.connected = true;
      // The rooms ride the socket: a fresh one needs them again. The
      // server reads the session cookie of this same origin at the
      // handshake, so a reconnect after sign-in rejoins as the member.
      this.socket?.emit('join', { gridIds: [...this.rooms] });
      if (this.cardHandlers) this.attachCardEvents();
      this.tell();
    });
    this.socket.on('disconnect', () => {
      this.state.connected = false;
      this.tell();
    });
  }

  /** Initial data for a viewer: the grids and cards they may see. */
  async snapshot(): Promise<{ grids: GridRecord[]; cards: CardRecord[] } | null> {
    try {
      return await fetch('/api/snapshot').then((r) => (r.ok ? r.json() : null));
    } catch {
      return null;
    }
  }

  /** Log card events coming from the rooms we joined. */
  onCardEvent(handlers: {
    created?: (card: CardRecord) => void;
    updated?: (card: CardRecord) => void;
    deleted?: (e: { id: string; gridId: string }) => void;
    expired?: (e: { ids: string[] }) => void;
  }): void {
    if (!this.socket) return;
    this.cardHandlers = handlers;
    this.attachCardEvents();
  }

  private attachCardEvents(): void {
    const handlers = this.cardHandlers;
    if (!this.socket || !handlers) return;
    this.socket.on('card:created', (c) => handlers.created?.(c));
    this.socket.on('card:updated', (c) => handlers.updated?.(c));
    this.socket.on('card:deleted', (e) => handlers.deleted?.(e));
    this.socket.on('card:expired', (e) => handlers.expired?.(e));
  }

  joinPublic(): void {
    this.socket?.emit('join', { gridIds: ['grid:public'] });
  }

  /** Join extra grid rooms (a group's shared wall) after they appear.
   * The rooms list is kept, so a reconnect — say, right after signing
   * in — re-joins every one of them as the fresh session's member. */
  joinGrids(gridIds: string[]): void {
    for (const id of gridIds) this.rooms.add(id);
    this.socket?.emit('join', { gridIds });
  }

  /** Latest cached campus news from the server's Bingyan poller. */
  async newsFeed(): Promise<Array<Record<string, string>>> {
    try {
      const feed = await fetch('/api/feeds/news').then((r) => (r.ok ? r.json() : null)) as
        { payload?: Array<Record<string, string>> } | null;
      const list = feed?.payload ?? [];
      this.state.news = list;
      this.tell();
      return list;
    } catch {
      return this.state.news;
    }
  }

  /** Pushed feed changes from the server's pollers. */
  onFeedEvent(handler: (source: string, payload: unknown) => void): void {
    this.socket?.on('feed:updated', (e: { source: string; payload: unknown }) => handler(e.source, e.payload));
  }

  async weatherFeed(): Promise<Record<string, string> | null> {
    try {
      const feed = await fetch('/api/feeds/weather').then((r) => (r.ok ? r.json() : null)) as
        { payload?: Record<string, string> } | null;
      return feed?.payload ?? null;
    } catch {
      return null;
    }
  }

  /** The signed-in viewer's timetable; null when away or refused. */
  async scheduleFeed(): Promise<SchedulePayload | null> {
    try {
      const res = await fetch('/api/feeds/schedule');
      if (!res.ok) return null;
      return (await res.json()) as SchedulePayload;
    } catch {
      return null;
    }
  }

  /* ----- accounts: register, login, logout ----- */

  /** Every customization the signed-in user saved on the server:
   * {key: value} with JSON-string values, empty when away or refused. */
  async prefs(): Promise<Record<string, string>> {
    try {
      const res = await fetch('/api/prefs');
      if (!res.ok) return {};
      const data = (await res.json()) as { prefs?: Record<string, string> };
      return data.prefs ?? {};
    } catch {
      return {};
    }
  }

  /** Save one customization for the signed-in user; false when refused.
   * The cookie carries the identity, so no token is needed here. */
  async savePref(key: string, value: unknown): Promise<boolean> {
    return this.putPref(`/api/prefs/${encodeURIComponent(key)}`, value, undefined);
  }

  /** The same, but as a given account (its remembered token): the flush
   * that runs when that account has just signed out, so the
   * customizations the wall held for it land in the database. Without a
   * remembered token the browser's cookies stand in (same origin),
   * which covers a session that began before this page did. */
  async savePrefAs(userId: string, key: string, value: unknown): Promise<boolean> {
    return this.putPref(`/api/prefs/${encodeURIComponent(key)}`, value, this.tokens.get(userId));
  }
  private async putPref(path: string, value: unknown, token: string | undefined): Promise<boolean> {
    try {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (token) headers.authorization = `Bearer ${token}`;
      const res = await fetch(path, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ value }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Create an account and start its session. Error text on refusal. */
  async register(args: {
    username: string;
    pin: string;
    displayName: string;
  }): Promise<{ user: ServerState['user'] } | { error: string }> {
    return this.post('/api/auth/register', args);
  }

  /** Sign in with username + PIN. Error text on refusal. */
  async login(args: { username: string; pin: string }): Promise<{ user: ServerState['user'] } | { error: string }> {
    return this.post('/api/auth/login', args);
  }

  /** Drop the session cookie; the wall returns to anonymous. */
  async logout(): Promise<void> {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch { /* away: the cookie dies with the session anyway */ }
    this.state.user = null;
    // The socket re-handshakes cookieless: its rooms are re-joined and
    // the server then treats it as the anonymous viewer it is again.
    this.reopen();
    this.tell();
  }

  /* ----- groups: create, invite code, accept ----- */

  /** POST JSON, return the parsed body; error text when refused. */
  private async send<T>(path: string, body: unknown): Promise<T | { error: string }> {
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const flat = data as { error?: string; fieldErrors?: Record<string, string[]>; message?: string };
        const first = flat.fieldErrors ? Object.values(flat.fieldErrors).flat()[0] : undefined;
        return { error: flat.error ?? first ?? flat.message ?? `failed (${res.status})` };
      }
      return data as T;
    } catch {
      return { error: 'the server is not reachable' };
    }
  }

  /** Make a group; its shared grid and invite code come back. */
  async createGroup(name: string): Promise<{ name: string; code: string; gridId: string } | { error: string }> {
    const data = await this.send<{ group?: { name: string }; inviteCode?: string; gridId?: string }>('/api/groups', { name });
    if ('error' in data) return data;
    if (!data.inviteCode || !data.gridId) return { error: 'the server answered without an invite' };
    return { name: data.group?.name ?? name, code: data.inviteCode, gridId: data.gridId };
  }

  /** Join a group by its invite code. */
  async acceptInvite(code: string): Promise<{ name: string; gridId: string } | { error: string }> {
    const data = await this.send<{ gridId?: string; name?: string }>('/api/invitations/accept', { code });
    if ('error' in data) return data;
    if (!data.gridId) return { error: 'the server answered without the group' };
    return { name: data.name ?? 'the group', gridId: data.gridId };
  }

  /** POST JSON and shape the answer as user-or-error. */
  private async post(path: string, body: unknown): Promise<{ user: ServerState['user'] } | { error: string }> {
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as
        | { user?: ServerState['user'] }
        | { error?: string }
        | Record<string, unknown>;
      if (!res.ok) {
        const flat = data as { error?: string; fieldErrors?: Record<string, string[]>; message?: string };
        const first = flat.fieldErrors
          ? Object.values(flat.fieldErrors).flat()[0]
          : undefined;
        return { error: flat.error ?? first ?? flat.message ?? `failed (${res.status})` };
      }
      const user = (data as { user?: ServerState['user'] }).user;
      if (!user) return { error: 'no user in the answer' };
      // The token of this sign-in is kept for the account it belongs to:
      // the shelf flush after a later sign-out authenticates with it.
      const token = (data as { token?: string }).token;
      if (typeof token === 'string' && token !== '') this.tokens.set(user.id, token);
      this.state.user = user;
      this.reopen();
      this.tell();
      return { user };
    } catch {
      return { error: 'the server is not reachable' };
    }
  }

  /** {ok, news: 'live' | 'demo'} from the server's health route. */
  async health(): Promise<{ news?: 'live' | 'demo' }> {
    try {
      return await fetch('/api/health').then((r) => r.json()) as { news?: 'live' | 'demo' };
    } catch {
      return {};
    }
  }

  /** Create a card; returns null when the server refused or is away. */
  async createCard(input: {
    gridId?: string;
    cx: number;
    cy: number;
    wCells: number;
    hCells: number;
    kind: string;
    payload: Record<string, string>;
    html?: string;
    css?: string;
    shaders?: string;
    expiresInSeconds?: number;
  }): Promise<CardRecord | null> {
    try {
      const res = await fetch('/api/cards', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!res.ok) return null;
      return ((await res.json()) as { card: CardRecord }).card;
    } catch {
      return null;
    }
  }

  /** Move or resize a card, or change its code, when the user owns it. */
  async patchCard(id: string, patch: Partial<{
    cx: number;
    cy: number;
    wCells: number;
    hCells: number;
    payload: Record<string, string>;
    html: string | null;
    css: string | null;
    shaders: string | null;
  }>): Promise<CardRecord | null> {
    try {
      const res = await fetch(`/api/cards/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return null;
      return ((await res.json()) as { card: CardRecord }).card;
    } catch {
      return null;
    }
  }

  async deleteCard(id: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/cards/${id}`, { method: 'DELETE' });
      return res.ok;
    } catch {
      return false;
    }
  }

  /* ----- admin: open reports, hide, unhide ----- */

  /** The open reports with their cards; [] when refused or away. */
  async openReports(): Promise<AdminReport[]> {
    try {
      const res = await fetch('/api/admin/reports');
      if (!res.ok) return [];
      const data = (await res.json()) as { reports?: AdminReport[] };
      return Array.isArray(data.reports) ? data.reports : [];
    } catch {
      return [];
    }
  }

  /** Hide or restore a reported card; false when refused. */
  async setHidden(cardId: string, hidden: boolean): Promise<boolean> {
    try {
      const res = await fetch(`/api/admin/cards/${cardId}/${hidden ? 'hide' : 'unhide'}`, { method: 'POST' });
      return res.ok;
    } catch {
      return false;
    }
  }
}
