// Storage: SQLite through node:sqlite, the driver built into Node 24+.
// Every table read or written by the server is defined here (DECISIONS D1);
// routes never write SQL.
//
// One file on disk (DATA_DIR/todaywall.db) or an in-memory database for
// tests. WAL keeps readers concurrent; the demo's writes are rare enough
// for the single-writer model.

import { DatabaseSync } from 'node:sqlite';
import { randomUUID, scryptSync } from 'node:crypto';
import type { CardRecord, GridRow } from '../../shared/cards.ts';

type Row = Record<string, unknown>;

/** A placeholder PIN hash for users created outside the auth routes (seed/tests). */
function hashPlaceholder(id: string): string {
  return scryptSync(id, 'todaywall-placeholder', 32).toString('hex');
}

export interface Db {
  cardCreate(card: CardRecord): void;
  cardGet(id: string): CardRecord | undefined;
  cardUpdate(id: string, patch: Partial<CardRecord>): void;
  cardDelete(id: string): void;
  cardsInGrid(gridIds: string[]): CardRecord[];
  cardsAlive(gridIds: string[]): CardRecord[];
  sweepExpired(now: string): string[];
  cardOverlap(args: {
    gridId: string; cx: number; cy: number; wCells: number; hCells: number;
    exceptId?: string;
  }): boolean;

  gridCreate(grid: Omit<GridRow, 'name'> & { internal: boolean }): void;
  gridGet(id: string): (GridRow & { internal?: boolean }) | undefined;
  gridsAll(): Array<GridRow & { internal: boolean }>;
  gridAccessGrant(gridId: string, userId: string, role: string): void;
  gridsForUser(userId: string): Array<{ gridId: string; role: string }>;
  publicGridId(): string | undefined;

  /* Users and sessions. */
  userCreate(id: string, username: string, displayName?: string, pinHash?: string): void;
  userByUsername(username: string): { id: string; username: string; displayName: string; pinHash: string } | undefined;
  userById(id: string): { id: string; username: string; displayName: string; isAdmin: boolean } | undefined;
  userSetAdmin(id: string, admin: boolean): void;
  sessionCreate(token: string, userId: string, expiresAt: string): void;
  sessionGet(token: string): { userId: string; expiresAt: string } | undefined;
  sessionDelete(token: string): void;

  /* Groups. */
  groupCreate(id: string, name: string, ownerId: string, code: string): void;
  groupByCode(code: string): { id: string; name: string; ownerId: string } | undefined;
  groupById(id: string): { id: string; name: string; ownerId: string; code: string } | undefined;
  /** Join a group; joining twice is a no-op (role refreshed). */
  groupMemberAdd(groupId: string, userId: string, role: string): void;
  groupMembersOf(groupId: string): Array<{ userId: string; role: string }>;
  gridGroupCreate(id: string, groupId: string, originX: number, originY: number, w: number, h: number): void;

  /* Widgets, reports, feeds, images, kv. */
  widgetCreate(id: string, userId: string, kind: string, payload: unknown, dueAt?: string): void;
  widgetsOf(userId: string): Array<{ id: string; kind: string; payload: unknown; dueAt?: string; done: boolean }>;
  reportCreate(id: string, cardId: string, reporterId: string, reason: string): void;
  reportsOpen(): Array<{
    id: string; cardId: string; reason: string; createdAt: string;
    card?: { kind?: string; title?: string; body?: string; hidden?: boolean };
  }>;
  feedGet(source: string): { payload: unknown; fetchedAt: string } | undefined;
  feedSet(source: string, payload: unknown): void;
  imageCreate(id: string, ownerId: string, mime: string, w: number, h: number, bytes: Buffer): void;
  imageGet(id: string): { ownerId: string; mime: string; w: number; h: number; bytes: Buffer } | undefined;

  /* Per-user saved customizations (wall layout, templates, shaders, settings). */
  prefGet(userId: string, key: string): string | undefined;
  prefSet(userId: string, key: string, value: string): void;
  prefsOf(userId: string): Record<string, string>;

  kvGet(key: string): string | undefined;
  kvSet(key: string, value: string): void;
}

/** The tables, shared with the seed script so it can prepare a file too. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  home_x INTEGER NOT NULL,
  home_y INTEGER NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  last_seen TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS grids (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('public','home','group')),
  owner_id TEXT,
  origin_x INTEGER NOT NULL,
  origin_y INTEGER NOT NULL,
  w INTEGER NOT NULL,
  h INTEGER NOT NULL,
  group_id TEXT,
  internal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS grid_access (
  grid_id TEXT NOT NULL REFERENCES grids(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('view','edit','owner')),
  UNIQUE(grid_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_access_user ON grid_access(user_id);

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  invite_code TEXT UNIQUE NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL REFERENCES groups(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL DEFAULT 'member',
  UNIQUE(group_id, user_id)
);

CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  grid_id TEXT NOT NULL REFERENCES grids(id),
  cx INTEGER NOT NULL,
  cy INTEGER NOT NULL,
  w_cells INTEGER NOT NULL,
  h_cells INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('news','event','comment','note','photo','widget')),
  theme TEXT,
  look TEXT,
  payload TEXT NOT NULL,
  html TEXT,
  css TEXT,
  shaders TEXT,
  author_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT,
  hidden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cards_pos ON cards(grid_id, cx, cy);
CREATE INDEX IF NOT EXISTS idx_cards_expiry ON cards(expires_at);

CREATE TABLE IF NOT EXISTS widget_items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('todo','class','mark')),
  payload TEXT NOT NULL,
  due_at TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(id),
  reporter_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feeds (
  source TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS images (
  id TEXT PRIMARY KEY,
  grid_id TEXT,
  owner_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  w INTEGER,
  h INTEGER,
  bytes BLOB NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One user's saved customizations, one row per kind of thing (the wall
-- layout, the templates, the wall shaders, the space settings). The
-- value is a JSON string the client wrote; the server does not read
-- inside it beyond checking that it parses.
CREATE TABLE IF NOT EXISTS prefs (
  user_id TEXT NOT NULL REFERENCES users(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
`;

const now = () => new Date().toISOString();

/** Row → CardRecord. */
function rowToCard(r: Row): CardRecord {
  return {
    id: r.id as string,
    gridId: r.grid_id as string,
    cx: r.cx as number,
    cy: r.cy as number,
    wCells: r.w_cells as number,
    hCells: r.h_cells as number,
    kind: r.kind as CardRecord['kind'],
    theme: (r.theme as string) ?? undefined,
    look: (r.look as string) ?? undefined,
    payload: JSON.parse(r.payload as string),
    html: (r.html as string) ?? undefined,
    css: (r.css as string) ?? undefined,
    shaders: (r.shaders as string) ?? undefined,
    authorId: r.author_id as string,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    expiresAt: (r.expires_at as string) ?? undefined,
    hidden: r.hidden === 1,
  };
}

export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  // A table made by an older build has no CSS and shader columns; adding
  // them keeps the world's cards (and their stored code) through the
  // upgrade.
  const columns = (db.prepare(`PRAGMA table_info(cards)`).all() as Array<{ name: string }>).map((c) => c.name);
  if (!columns.includes('css')) db.exec(`ALTER TABLE cards ADD COLUMN css TEXT`);
  if (!columns.includes('shaders')) db.exec(`ALTER TABLE cards ADD COLUMN shaders TEXT`);

  const stmt = (sql: string) => db.prepare(sql);

  const publicGrid = () =>
    (db.prepare(`SELECT id FROM grids WHERE kind = 'public' LIMIT 1`).get() as Row | undefined)?.id as
      string | undefined;

  return {
    cardCreate(c) {
      stmt(
        `INSERT INTO cards (id, grid_id, cx, cy, w_cells, h_cells, kind, theme, look, payload, html, css, shaders,
          author_id, created_at, updated_at, expires_at, hidden)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        c.id, c.gridId, c.cx, c.cy, c.wCells, c.hCells, c.kind, c.theme ?? null, c.look ?? null,
        JSON.stringify(c.payload), c.html ?? null, c.css ?? null, c.shaders ?? null,
        c.authorId, c.createdAt, c.updatedAt,
        c.expiresAt ?? null, c.hidden ? 1 : 0,
      );
    },

    cardGet(id) {
      const r = stmt(`SELECT * FROM cards WHERE id = ?`).get(id) as Row | undefined;
      return r ? rowToCard(r) : undefined;
    },

    cardUpdate(id, patch) {
      const cur = this.cardGet(id);
      if (!cur) return;
      const next = { ...cur, ...patch, updatedAt: now() };
      stmt(
        `UPDATE cards SET cx=?, cy=?, w_cells=?, h_cells=?, kind=?, theme=?, look=?, payload=?,
         html=?, css=?, shaders=?, expires_at=?, hidden=?, updated_at=? WHERE id=?`,
      ).run(
        next.cx, next.cy, next.wCells, next.hCells, next.kind, next.theme ?? null, next.look ?? null,
        JSON.stringify(next.payload), next.html ?? null, next.css ?? null, next.shaders ?? null,
        next.expiresAt ?? null,
        next.hidden ? 1 : 0, next.updatedAt, id,
      );
    },

    cardDelete(id) {
      stmt(`DELETE FROM cards WHERE id = ?`).run(id);
    },

    cardsInGrid(gridIds) {
      if (gridIds.length === 0) return [];
      const placeholder = gridIds.map(() => '?').join(',');
      const rows = stmt(
        `SELECT * FROM cards WHERE grid_id IN (${placeholder}) ORDER BY created_at ASC`,
      ).all(...gridIds) as unknown as Row[];
      return rows.map(rowToCard);
    },

    cardsAlive(gridIds) {
      if (gridIds.length === 0) return [];
      const placeholder = gridIds.map(() => '?').join(',');
      const rows = stmt(
        `SELECT * FROM cards WHERE grid_id IN (${placeholder})
         AND hidden = 0 AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY created_at ASC`,
      ).all(...gridIds, now()) as unknown as Row[];
      return rows.map(rowToCard);
    },

    sweepExpired(expiryMark) {
      const ids = (
        stmt(`SELECT id FROM cards WHERE expires_at IS NOT NULL AND expires_at <= ?`).all(
          expiryMark,
        ) as unknown as Row[]
      ).map((r) => r.id as string);
      if (ids.length > 0) {
        const placeholder = ids.map(() => '?').join(',');
        stmt(`DELETE FROM cards WHERE id IN (${placeholder})`).run(...ids);
      }
      return ids;
    },

    cardOverlap({ gridId, cx, cy, wCells, hCells, exceptId }) {
      const rows = db
        .prepare(
          `SELECT cx, cy, w_cells, h_cells FROM cards
           WHERE grid_id = ? AND hidden = 0 AND (expires_at IS NULL OR expires_at > ?)
           AND id != COALESCE(?, '')`,
        )
        .all(gridId, now(), exceptId ?? null) as unknown as Row[];
      return rows.some(
        (r) =>
          cx < (r.cx as number) + (r.w_cells as number) &&
          cx + wCells > (r.cx as number) &&
          cy < (r.cy as number) + (r.h_cells as number) &&
          cy + hCells > (r.cy as number),
      );
    },

    gridCreate(g) {
      stmt(
        `INSERT INTO grids (id, kind, owner_id, origin_x, origin_y, w, h, group_id, internal, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        g.id, g.kind, g.ownerId ?? null, g.originX, g.originY, g.w, g.h, g.groupId ?? null,
        g.internal ? 1 : 0, now(),
      );
    },

    gridGet(id) {
      const r = stmt(`SELECT * FROM grids WHERE id = ?`).get(id) as Row | undefined;
      if (!r) return undefined;
      return {
        id: r.id as string,
        kind: r.kind as GridRow['kind'],
        ownerId: (r.owner_id as string) ?? undefined,
        originX: r.origin_x as number,
        originY: r.origin_y as number,
        w: r.w as number,
        h: r.h as number,
        groupId: (r.group_id as string) ?? undefined,
        internal: r.internal === 1,
      };
    },

    gridsAll() {
      const rows = stmt(`SELECT * FROM grids ORDER BY created_at ASC`).all() as unknown as Row[];
      return rows.map((r) => ({
        id: r.id as string,
        kind: r.kind as GridRow['kind'],
        ownerId: (r.owner_id as string) ?? undefined,
        originX: r.origin_x as number,
        originY: r.origin_y as number,
        w: r.w as number,
        h: r.h as number,
        groupId: (r.group_id as string) ?? undefined,
        internal: r.internal === 1,
      }));
    },

    gridAccessGrant(gridId, userId, role) {
      stmt(
        `INSERT INTO grid_access (grid_id, user_id, role) VALUES (?,?,?)
         ON CONFLICT(grid_id, user_id) DO UPDATE SET role = excluded.role`,
      ).run(gridId, userId, role);
    },

    gridsForUser(userId) {
      const rows = stmt(
        `SELECT grid_id, role FROM grid_access WHERE user_id = ?`,
      ).all(userId) as unknown as Row[];
      return rows.map((r) => ({ gridId: r.grid_id as string, role: r.role as string }));
    },

    publicGridId() {
      return publicGrid();
    },

    userCreate(id, username, displayName, pinHash) {
      stmt(
        `INSERT INTO users (id, username, display_name, pin_hash, home_x, home_y, is_admin, created_at)
         VALUES (?,?,?,?,?,?,0,?)`,
      ).run(id, username, displayName ?? username, pinHash ?? hashPlaceholder(id), 0, 0, now());
    },

    groupCreate(id, name, ownerId, code) {
      stmt(`INSERT INTO groups (id, name, owner_id, invite_code, created_at) VALUES (?,?,?,?,?)`).run(
        id, name, ownerId, code, now(),
      );
    },

    groupMemberAdd(groupId, userId, role) {
      stmt(
        `INSERT INTO group_members (group_id, user_id, role) VALUES (?,?,?)
         ON CONFLICT(group_id, user_id) DO UPDATE SET role = excluded.role`,
      ).run(groupId, userId, role);
    },

    groupMembersOf(groupId) {
      const rows = stmt(
        `SELECT user_id, role FROM group_members WHERE group_id = ?`,
      ).all(groupId) as unknown as Row[];
      return rows.map((r) => ({ userId: r.user_id as string, role: r.role as string }));
    },

    gridGroupCreate(id, groupId, originX, originY, w, h) {
      stmt(
        `INSERT INTO grids (id, kind, owner_id, origin_x, origin_y, w, h, group_id, internal, created_at)
         VALUES (?, 'group', NULL, ?, ?, ?, ?, ?, 0, ?)`,
      ).run(id, originX, originY, w, h, groupId, now());
    },

    userByUsername(username) {
      const r = stmt(`SELECT * FROM users WHERE username = ?`).get(username) as Row | undefined;
      if (!r) return undefined;
      return {
        id: r.id as string,
        username: r.username as string,
        displayName: r.display_name as string,
        pinHash: r.pin_hash as string,
      };
    },

    userById(id) {
      const r = stmt(`SELECT id, username, display_name, is_admin FROM users WHERE id = ?`).get(id) as
        Row | undefined;
      if (!r) return undefined;
      return {
        id: r.id as string, username: r.username as string,
        displayName: r.display_name as string, isAdmin: Boolean(r.is_admin),
      };
    },

    userSetAdmin(id, admin) {
      stmt(`UPDATE users SET is_admin = ? WHERE id = ?`).run(admin ? 1 : 0, id);
    },

    sessionCreate(token, userId, expiresAt) {
      stmt(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)`).run(token, userId, expiresAt);
    },

    sessionGet(token) {
      const r = stmt(`SELECT user_id, expires_at FROM sessions WHERE token = ?`).get(token) as Row | undefined;
      if (!r) return undefined;
      return { userId: r.user_id as string, expiresAt: r.expires_at as string };
    },

    sessionDelete(token) {
      stmt(`DELETE FROM sessions WHERE token = ?`).run(token);
    },

    groupByCode(code) {
      const r = stmt(`SELECT id, name, owner_id FROM groups WHERE invite_code = ?`).get(code) as
        Row | undefined;
      if (!r) return undefined;
      return { id: r.id as string, name: r.name as string, ownerId: r.owner_id as string };
    },

    groupById(id) {
      const r = stmt(`SELECT id, name, owner_id, invite_code FROM groups WHERE id = ?`).get(id) as Row | undefined;
      if (!r) return undefined;
      return { id: r.id as string, name: r.name as string, ownerId: r.owner_id as string, code: r.invite_code as string };
    },

    widgetCreate(id, userId, kind, payload, dueAt) {
      stmt(
        `INSERT INTO widget_items (id, user_id, kind, payload, due_at, done, created_at)
         VALUES (?,?,?,?,?,0,?)`,
      ).run(id, userId, kind, JSON.stringify(payload), dueAt ?? null, now());
    },

    widgetsOf(userId) {
      const rows = stmt(
        `SELECT * FROM widget_items WHERE user_id = ? ORDER BY created_at ASC`,
      ).all(userId) as unknown as Row[];
      return rows.map((r) => ({
        id: r.id as string,
        kind: r.kind as string,
        payload: JSON.parse(r.payload as string),
        dueAt: (r.due_at as string) ?? undefined,
        done: r.done === 1,
      }));
    },

    reportCreate(id, cardId, reporterId, reason) {
      stmt(
        `INSERT INTO reports (id, card_id, reporter_id, reason, status, created_at)
         VALUES (?,?,?,?, 'open', ?)`,
      ).run(id, cardId, reporterId, reason, now());
    },

    reportsOpen() {
      const rows = stmt(
        `SELECT r.id, r.card_id, r.reason, r.created_at, c.kind, c.payload, c.hidden
         FROM reports r LEFT JOIN cards c ON c.id = r.card_id
         WHERE r.status = 'open' ORDER BY r.created_at DESC`,
      ).all() as unknown as Row[];
      return rows.map((r) => {
        let payload: Record<string, string> = {};
        try { payload = JSON.parse((r.payload as string) ?? '{}') as Record<string, string>; } catch { /* gone */ }
        return {
          id: r.id as string,
          cardId: r.card_id as string,
          reason: r.reason as string,
          createdAt: r.created_at as string,
          card: {
            kind: (r.kind as string) ?? undefined,
            title: payload.title,
            body: payload.body,
            hidden: r.hidden === 1,
          },
        };
      });
    },

    feedGet(source) {
      const r = stmt(`SELECT payload, fetched_at FROM feeds WHERE source = ?`).get(source) as
        Row | undefined;
      if (!r) return undefined;
      return { payload: JSON.parse(r.payload as string), fetchedAt: r.fetched_at as string };
    },

    feedSet(source, payload) {
      stmt(
        `INSERT INTO feeds (source, payload, fetched_at) VALUES (?,?,?)
         ON CONFLICT(source) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at`,
      ).run(source, JSON.stringify(payload), now());
    },

    imageCreate(id, ownerId, mime, w, h, bytes) {
      stmt(
        `INSERT INTO images (id, owner_id, mime, w, h, bytes, created_at) VALUES (?,?,?,?,?,?,?)`,
      ).run(id, ownerId, mime, w, h, bytes, now());
    },

    imageGet(id) {
      const r = stmt(`SELECT owner_id, mime, w, h, bytes FROM images WHERE id = ?`).get(id) as
        Row | undefined;
      if (!r) return undefined;
      return {
        ownerId: r.owner_id as string,
        mime: r.mime as string,
        w: r.w as number,
        h: r.h as number,
        bytes: r.bytes as Buffer,
      };
    },

    prefGet(userId, key) {
      const r = stmt(`SELECT value FROM prefs WHERE user_id = ? AND key = ?`).get(userId, key) as
        Row | undefined;
      return r ? (r.value as string) : undefined;
    },

    prefSet(userId, key, value) {
      stmt(
        `INSERT INTO prefs (user_id, key, value, updated_at) VALUES (?,?,?,?)
         ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).run(userId, key, value, now());
    },

    prefsOf(userId) {
      const rows = stmt(`SELECT key, value FROM prefs WHERE user_id = ?`).all(userId) as
        unknown as Row[];
      const out: Record<string, string> = {};
      for (const r of rows) out[r.key as string] = r.value as string;
      return out;
    },

    kvGet(key) {
      const r = stmt(`SELECT value FROM kv WHERE key = ?`).get(key) as Row | undefined;
      return r ? (r.value as string) : undefined;
    },

    kvSet(key, value) {
      stmt(
        `INSERT INTO kv (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      ).run(key, value);
    },
  };
}

/** New id: a UUID string, per PLAN.md 6.1. */
export function newId(): string {
  return randomUUID();
}
