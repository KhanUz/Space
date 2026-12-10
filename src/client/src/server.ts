// The server link: REST for snapshots and writes, Socket.IO for live
// updates. The wall asks here instead of localStorage when the server is
// reachable; every failure falls back silently so the wall keeps working
// offline (README "where the data lives").

import { io, type Socket } from 'socket.io-client';
import type { CardRecord, GridRecord } from '../../shared/cards.ts';

/** The timetable feed the wall renders into the classes widget. */
export interface SchedulePayload {
  ok: boolean;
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
  user: { id: string; username: string; displayName: string; gridId?: string } | null;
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
  private listeners = new Set<Listener>();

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

    this.socket = io({ transports: ['websocket', 'polling'] });
    this.socket.on('connect', () => {
      this.state.connected = true;
      this.tell();
    });
    this.socket.on('disconnect', () => {
      this.state.connected = false;
      this.tell();
    });

    try {
      const me = await fetch('/api/me').then((r) => r.json()) as {
        user: ServerState['user'];
      };
      this.state.user = me.user ?? null;
    } catch {
      /* anonymous is fine */
    }
    this.tell();
    return true;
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
    this.socket.on('card:created', (c) => handlers.created?.(c));
    this.socket.on('card:updated', (c) => handlers.updated?.(c));
    this.socket.on('card:deleted', (e) => handlers.deleted?.(e));
    this.socket.on('card:expired', (e) => handlers.expired?.(e));
  }

  joinPublic(): void {
    this.socket?.emit('join', { gridIds: ['grid:public'] });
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

  /** Move or resize a card the user owns. */
  async patchCard(id: string, patch: Partial<{
    cx: number;
    cy: number;
    wCells: number;
    hCells: number;
    payload: Record<string, string>;
    html: string | null;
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
}
