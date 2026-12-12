// Live updates over Socket.IO (PLAN.md 6.4). Sockets join rooms per grid;
// every emission is filtered through the same permission checks as REST.

import type { Server, Socket } from 'socket.io';
import type { Db } from './db.ts';
import type { Feeds } from './feeds.ts';
import { canRead, roleIn } from './permissions.ts';
import { SESSION_COOKIE_NAME } from './service.ts';
import type { CardRecord } from '../../shared/cards.ts';

export interface Emitter {
  cardCreated(card: CardRecord): void;
  cardUpdated(card: CardRecord): void;
  cardDeleted(card: CardRecord): void;
  cardsExpired(cards: string[]): void;
  feedUpdated(source: string, payload: unknown): void;
  gridCreated(gridId: string): void;
}

const MAX_ROOMS = 20;

export function registerLive(io: Server, db: Db, feeds: Feeds): void {
  // socket → authenticated user. The session cookie rides the websocket
  // handshake of the same origin, so the user is known at connection;
  // the `auth` event remains as a fallback for a client that connects
  // before the cookie was set (a sign-in while the wall is open).
  const userIds = new WeakMap<Socket, string | null>();

  const userOfToken = (token: string | undefined): string | null => {
    if (!token) return null;
    const session = db.sessionGet(token);
    return session && new Date(session.expiresAt).getTime() > Date.now() ? session.userId : null;
  };
  const cookieToken = (socket: Socket): string | undefined => {
    const raw = socket.handshake.headers.cookie ?? '';
    const pair = raw.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
    return pair?.slice(SESSION_COOKIE_NAME.length + 1) || undefined;
  };

  io.on('connection', (socket) => {
    userIds.set(socket, userOfToken(cookieToken(socket)));

    socket.on('auth', ({ token }: { token?: string }) => {
      userIds.set(socket, userOfToken(token));
    });

    socket.on('join', ({ gridIds }: { gridIds?: string[] }) => {
      const viewer = userIds.get(socket) ?? null;
      const ids = (gridIds ?? []).slice(0, MAX_ROOMS);
      for (const gridId of ids) {
        if (typeof gridId !== 'string') continue;
        if (canRead(viewer, gridId, db)) socket.join(`grid:${gridId}`);
      }
    });

    socket.on('leave', ({ gridIds }: { gridIds?: string[] }) => {
      for (const gridId of (gridIds ?? []).slice(0, MAX_ROOMS)) {
        if (typeof gridId === 'string') socket.leave(`grid:${gridId}`);
      }
    });
  });

  const emitToGrid = (gridId: string, event: string, payload: unknown): void => {
    io.to(`grid:${gridId}`).emit(event, payload);
  };

  const emitter: Emitter = {
    cardCreated(card) {
      emitToGrid(card.gridId, 'card:created', card);
    },
    cardUpdated(card) {
      emitToGrid(card.gridId, 'card:updated', card);
    },
    cardDeleted(card) {
      emitToGrid(card.gridId, 'card:deleted', { id: card.id, gridId: card.gridId });
    },
    cardsExpired(ids) {
      // One event per grid: the client drops every id it knows.
      const byGrid = new Map<string, string[]>();
      for (const id of ids) {
        const card = db.cardGet(id);
        if (!card) continue;
        const list = byGrid.get(card.gridId) ?? [];
        list.push(id);
        byGrid.set(card.gridId, list);
      }
      for (const [gridId, list] of byGrid) {
        emitToGrid(gridId, 'card:expired', { ids: list });
      }
    },
    feedUpdated(source, payload) {
      // Feeds are public: news and weather land on the public wall.
      const grid = db.publicGridId();
      if (grid) emitToGrid(grid, 'feed:updated', { source, payload });
    },
    gridCreated(gridId) {
      emitToGrid(gridId, 'grid:created', { gridId });
    },
  };

  registerEmitter(emitter);
  void feeds;
}

let current: Emitter | null = null;

/** The emitter the service layer calls; set once at registerLive. */
export function registerEmitter(e: Emitter): void {
  current = e;
}

export function getEmitter(): Emitter {
  if (!current) throw new Error('live not started');
  return current;
}

export { roleIn };
