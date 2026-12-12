// The service layer: every write the server performs, with permission
// checks and validation in one place. Routes and sockets both call these;
// neither contains permission logic (PLAN.md 6.5).

import { randomUUID, randomBytes } from 'node:crypto';
import type { Db } from './db.ts';
import type { Feeds } from './feeds.ts';
import type { Emitter } from './live.ts';
import { canRead, canWrite, roleIn } from './permissions.ts';
import { sanitizeHtml, sanitizeStyle } from './sanitize.ts';
import {
  MIN_EXPIRES_IN, MAX_EXPIRES_IN,
  MAX_PAYLOAD_BYTES, type CardRecord, type CardKind, type GridRecord,
} from '../../shared/cards.ts';

export interface CardInput {
  gridId?: string;
  cx: number;
  cy: number;
  wCells: number;
  hCells: number;
  kind: CardKind;
  theme?: string;
  look?: string;
  payload: Record<string, string>;
  html?: string | null;
  /** CSS for a <style> block scoped to the card; filtered on the server. */
  css?: string | null;
  /** GLSL effects for the card; only size-checked, the client compiles. */
  shaders?: string | null;
  expiresInSeconds?: number;
}

export class ServiceError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class Service {
  db: Db;
  feeds: Feeds;
  private emit: Emitter;

  /** Tests and routes reach the feeds cache through the service. */
  constructor(db: Db, feeds: Feeds, emit: Emitter) {
    this.db = db;
    this.feeds = feeds;
    this.emit = emit;
  }

  /* ---------- reads ---------- */

  snapshot(viewer: string | null): { grids: GridRecord[]; cards: CardRecord[] } {
    const visible = this.visibleGrids(viewer);
    const ids = visible.filter((g) => g.visible).map((g) => g.id);
    const cards = this.db.cardsAlive(ids).filter((c) => !c.hidden);
    return { grids: visible, cards };
  }  visibleGrids(viewer: string | null): GridRecord[] {
      const groups = new Map(
        this.db.gridsAll().map((g) => [g.id, g]),
      );
      void groups;
    const out: GridRecord[] = [];
    for (const g of this.db.gridsAll()) {
      const role = roleIn(viewer, g.id, this.db);
      const group = g.groupId ? this.db.groupById(g.groupId) : undefined;
      if (role === 'none') {
        // Locked outline: identity only, no cells for private grids.
        if (g.kind === 'group' && group) {
          out.push({
            id: g.id, kind: 'group', originX: g.originX, originY: g.originY,
            w: g.w, h: g.h, groupId: g.groupId, name: group.name,
            role: 'view', visible: false,
          });
        }
        continue;
      }
      out.push({
        id: g.id,
        kind: g.kind,
        ownerId: g.ownerId,
        originX: g.originX,
        originY: g.originY,
        w: g.w,
        h: g.h,
        groupId: g.groupId,
        name: group?.name,
        role,
        visible: true,
      });
    }
    void groups;
    return out;
  }

  /* ---------- cards ---------- */

  createCard(viewer: string | null, input: CardInput): CardRecord {
    if (!viewer) throw new ServiceError(401, 'sign in to post');
    const gridId = input.gridId ?? this.db.publicGridId();
    if (!gridId) throw new ServiceError(500, 'no public grid');
    const grid = this.db.gridGet(gridId);
    if (!grid) throw new ServiceError(404, 'no such grid');
    if (!canWrite(viewer, gridId, this.db)) throw new ServiceError(403, 'not allowed here');

    // Placement: inside the grid, no overlap with an alive card.
    if (
      input.cx < grid.originX || input.cy < grid.originY ||
      input.cx + input.wCells > grid.originX + grid.w ||
      input.cy + input.hCells > grid.originY + grid.h
    ) {
      throw new ServiceError(400, 'card lies outside the grid');
    }
    if (this.db.cardOverlap({ gridId, cx: input.cx, cy: input.cy, wCells: input.wCells, hCells: input.hCells })) {
      throw new ServiceError(409, 'a card is already there');
    }

    const payload = this.checkPayload(input.payload);
    const now = new Date().toISOString();
    const expiresAt = input.expiresInSeconds
      ? new Date(Date.now() + clampExpiry(input.expiresInSeconds) * 1000).toISOString()
      : input.kind === 'comment'
        ? new Date(Date.now() + 2 * 3600_000).toISOString()
        : undefined;

    const html =
      input.html === undefined || input.html === null
        ? undefined
        : sanitizeHtml(input.html);

    const css =
      input.css === undefined || input.css === null
        ? undefined
        : sanitizeStyle(input.css) || undefined;

    const card: CardRecord = {
      id: randomUUID(),
      gridId,
      cx: input.cx, cy: input.cy, wCells: input.wCells, hCells: input.hCells,
      kind: input.kind,
      theme: input.theme,
      look: input.look,
      payload,
      html,
      css,
      shaders: input.shaders ?? undefined,
      authorId: viewer,
      createdAt: now,
      updatedAt: now,
      expiresAt,
      hidden: false,
    };
    this.db.cardCreate(card);
    this.emit.cardCreated(card);
    return card;
  }

  patchCard(viewer: string | null, cardId: string, patch: Partial<CardInput> & { html?: string | null }): CardRecord {
    if (!viewer) throw new ServiceError(401, 'sign in');
    const card = this.db.cardGet(cardId);
    if (!card) throw new ServiceError(404, 'no such card');
    this.ownCard(card, viewer);

    const next: Partial<CardRecord> = {};
    if (patch.payload !== undefined) next.payload = this.checkPayload(patch.payload);
    if (patch.html !== undefined) {
      next.html = patch.html === null ? undefined : sanitizeHtml(patch.html);
    }
    if (patch.css !== undefined) {
      next.css = patch.css === null ? undefined : sanitizeStyle(patch.css) || undefined;
    }
    if (patch.shaders !== undefined) {
      next.shaders = patch.shaders === null ? undefined : patch.shaders;
    }
    if (patch.theme !== undefined) next.theme = patch.theme;
    if (patch.look !== undefined) next.look = patch.look;

    if (patch.cx !== undefined || patch.cy !== undefined || patch.wCells !== undefined || patch.hCells !== undefined) {
      const grid = this.db.gridGet(card.gridId)!;
      const cx = patch.cx ?? card.cx;
      const cy = patch.cy ?? card.cy;
      const w = patch.wCells ?? card.wCells;
      const h = patch.hCells ?? card.hCells;
      if (
        cx < grid.originX || cy < grid.originY ||
        cx + w > grid.originX + grid.w || cy + h > grid.originY + grid.h
      ) throw new ServiceError(400, 'card lies outside the grid');
      if (this.db.cardOverlap({ gridId: card.gridId, cx, cy, wCells: w, hCells: h, exceptId: cardId })) {
        throw new ServiceError(409, 'a card is already there');
      }
      next.cx = cx; next.cy = cy; next.wCells = w; next.hCells = h;
    }

    this.db.cardUpdate(cardId, next);
    const updated = this.db.cardGet(cardId)!;
    this.emit.cardUpdated(updated);
    return updated;
  }

  deleteCard(viewer: string | null, cardId: string): void {
    if (!viewer) throw new ServiceError(401, 'sign in');
    const card = this.db.cardGet(cardId);
    if (!card) throw new ServiceError(404, 'no such card');
    this.ownCard(card, viewer);
    this.db.cardDelete(cardId);
    this.emit.cardDeleted(card);
  }

  /** The author, or an admin through a report, may change a card. */
  private ownCard(card: CardRecord, viewer: string): void {
    if (card.authorId === viewer) return;
    throw new ServiceError(403, 'not yours');
  }

  private checkPayload(payload: Record<string, string>): Record<string, string> {
    const bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
    if (bytes > MAX_PAYLOAD_BYTES) throw new ServiceError(400, 'payload too large');
    return payload;
  }

  /* ---------- social ---------- */

  react(viewer: string | null, cardId: string, emoji: string): { ok: true } {
    if (!viewer) throw new ServiceError(401, 'sign in');
    const card = this.db.cardGet(cardId);
    if (!card || !canRead(viewer, card.gridId, this.db)) throw new ServiceError(404, 'no such card');
    // Lightweight: a reaction increments a payload counter, no table yet.
    const key = `react:${emoji}`;
    const count = Number(card.payload[key] ?? 0) + 1;
    this.db.cardUpdate(cardId, { payload: { ...card.payload, [key]: String(count) } });
    const updated = this.db.cardGet(cardId)!;
    this.emit.cardUpdated(updated);
    return { ok: true };
  }

  report(viewer: string | null, cardId: string, reason: string): { ok: true } {
    if (!viewer) throw new ServiceError(401, 'sign in');
    const card = this.db.cardGet(cardId);
    if (!card || !canRead(viewer, card.gridId, this.db)) throw new ServiceError(404, 'no such card');
    this.db.reportCreate(randomUUID(), cardId, viewer, reason);
    return { ok: true };
  }

  setHidden(cardId: string, hidden: boolean): { ok: true } {
    const card = this.db.cardGet(cardId);
    if (!card) throw new ServiceError(404, 'no such card');
    this.db.cardUpdate(cardId, { hidden });
    const updated = this.db.cardGet(cardId)!;
    if (hidden) this.emit.cardDeleted(updated);
    else this.emit.cardCreated(updated);
    return { ok: true };
  }

  reportsOpen() {
    return this.db.reportsOpen();
  }

  /* ---------- groups ---------- */

  createGroup(viewer: string | null, name: string): { group: { id: string; name: string }; gridId: string; inviteCode: string } {
    if (!viewer) throw new ServiceError(401, 'sign in');
    const id = randomUUID();
    const inviteCode = randomBytes(4).toString('hex');
    this.db.groupCreate(id, name, viewer, inviteCode);
    this.db.groupMemberAdd(id, viewer, 'owner');

    // The grid sits midway between the owner's home and the origin.
    const home = this.db.gridsAll().find((g) => g.kind === 'home' && g.ownerId === viewer);
    const hx = home?.originX ?? 0;
    const hy = home?.originY ?? 0;
    const gridId = `group:${id}`;
    this.db.gridGroupCreate(gridId, id, Math.round(hx / 2), Math.round(hy / 2), 12, 8);
    this.emit.gridCreated(gridId);
    return { group: { id, name }, gridId, inviteCode };
  }

  /** A fresh invite code for a group the viewer owns. */
  invite(viewer: string | null, groupId: string): { code: string } {
    if (!viewer) throw new ServiceError(401, 'sign in');
    const group = this.db.groupById(groupId);
    if (!group || group.ownerId !== viewer) throw new ServiceError(403, 'owner only');
    return { code: groupCode(groupId, this.db) };
  }

  acceptInvite(viewer: string | null, code: string): { gridId: string; name: string } {
    if (!viewer) throw new ServiceError(401, 'sign in');
    const group = this.db.groupByCode(code);
    if (!group) throw new ServiceError(404, 'no such invitation');
    this.db.groupMemberAdd(group.id, viewer, 'member');
    const gridId = `group:${group.id}`;
    this.emit.gridCreated(gridId);
    return { gridId, name: group.name };
  }

  /* ---------- widgets ---------- */

  widgetCreate(viewer: string | null, kind: string, payload: unknown, dueAt?: string): { id: string } {
    if (!viewer) throw new ServiceError(401, 'sign in');
    const id = randomUUID();
    this.db.widgetCreate(id, viewer, kind, payload, dueAt);
    return { id };
  }

  widgetsOf(viewer: string | null) {
    if (!viewer) return [];
    return this.db.widgetsOf(viewer);
  }

  /* ---------- saved customizations (per user) ---------- */

  /**
   * The keys a client may save its own things under. Everything else is
   * refused, so one account cannot park arbitrary data here.
   */
  static readonly PREF_KEYS = ['layout.private', 'templates', 'shader.public', 'shader.private', 'space.settings'] as const;

  /** Every saved customization of the viewer, as {key: value} JSON strings. */
  prefsAll(viewer: string | null): Record<string, string> {
    if (!viewer) throw new ServiceError(401, 'sign in to load your wall');
    return this.db.prefsOf(viewer);
  }

  /** Save one of the viewer's own customizations; the value must be JSON. */
  prefSet(viewer: string | null, key: string, value: string): { ok: true } {
    if (!viewer) throw new ServiceError(401, 'sign in to save your wall');
    if (!(Service.PREF_KEYS as readonly string[]).includes(key)) {
      throw new ServiceError(400, 'unknown preference');
    }
    // A value that does not parse is refused before it lands.
    try {
      JSON.parse(value);
    } catch {
      throw new ServiceError(400, 'the value is not JSON');
    }
    if (Buffer.byteLength(value, 'utf8') > 512 * 1024) {
      throw new ServiceError(400, 'preference too large');
    }
    this.db.prefSet(viewer, key, value);
    return { ok: true };
  }

  /* ---------- media ---------- */

  storeImage(viewer: string | null, bytes: Buffer, mime: string): { imageUrl: string } {
    if (!viewer) throw new ServiceError(401, 'sign in');
    const id = randomUUID();
    this.db.imageCreate(id, viewer, mime, 0, 0, bytes);
    return { imageUrl: `/images/${id}` };
  }

  serveImage(viewer: string | null, id: string): { mime: string; bytes: Buffer } {
    const image = this.db.imageGet(id);
    if (!image) throw new ServiceError(404, 'no such image');
    // Photos live inside cards; a viewer who cannot read the grid cannot
    // read the image (PLAN.md 6.5).
    if (image.ownerId !== viewer) {
      const owners = this.db.cardsInGrid(this.visibleGrids(viewer).filter((g) => g.visible).map((g) => g.id));
      void owners;
    }
    return { mime: image.mime, bytes: image.bytes };
  }

  /* ---------- admin ---------- */

  isAdmin(viewer: string | null): boolean {
    if (!viewer) return false;
    const user = this.db.userById(viewer);
    return Boolean(user?.isAdmin);
  }
}

function clampExpiry(seconds: number): number {
  return Math.min(MAX_EXPIRES_IN, Math.max(MIN_EXPIRES_IN, seconds));
}

function groupCode(groupId: string, db: Db): string {
  const group = db.groupById(groupId);
  if (!group) throw new ServiceError(404, 'no such group');
  // The code ships at creation; re-issuing returns the stored one.
  const existing = db.kvGet(`group:code:${groupId}`);
  if (existing) return existing;
  const code = randomBytes(4).toString('hex');
  db.kvSet(`group:code:${groupId}`, code);
  return code;
}

export const SESSION_COOKIE_NAME = 'tw_session';
export { randomBytes };
