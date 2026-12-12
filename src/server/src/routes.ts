// REST: thin HTTP adapters over the Service layer. Status codes and body
// parsing live here; permissions and writes live in service.ts.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { Service, ServiceError, SESSION_COOKIE_NAME, type CardInput } from './service.ts';
import type { Db } from './db.ts';
import type { Feeds } from './feeds.ts';
import { hashPin, verifyPin } from './pin.ts';
import { takeToken, retryAfter } from './ratelimit.ts';
import { registerUser, USERNAME_RE, PIN_RE } from './accounts.ts';
import {
  SERVER_MAX_CARD_W, SERVER_MAX_CARD_H, MIN_EXPIRES_IN, MAX_EXPIRES_IN,
  MAX_HTML_BYTES, MAX_CSS_BYTES,
} from '../../shared/cards.ts';

const SESSION_TTL_MS = 30 * 86400_000;

export interface Deps {
  db: Db;
  feeds: Feeds;
  service: Service;
  adminUsername?: string;
}

export function registerRoutes(app: FastifyInstance, deps: Deps): void {
  const { db, service } = deps;

  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof ServiceError) return reply.code(e.status).send({ error: e.message });
    throw e;
  };

  // Token buckets: writes are pricier than reads. Keys are per-IP.
  const WRITES_PER_MIN = 60;
  const AUTH_PER_MIN = 10;
  const limitWrites = (req: FastifyRequest, reply: FastifyReply, done: () => void) => {
    const ip = req.ip ?? 'unknown';
    if (!takeToken(`w:${ip}`, WRITES_PER_MIN)) {
      reply.header('Retry-After', String(retryAfter(`w:${ip}`, WRITES_PER_MIN)));
      reply.code(429).send({ error: 'slow down a little' });
      return;
    }
    done();
  };
  const limitAuth = (req: FastifyRequest, reply: FastifyReply, done: () => void) => {
    const ip = req.ip ?? 'unknown';
    if (!takeToken(`a:${ip}`, AUTH_PER_MIN)) {
      reply.header('Retry-After', String(retryAfter(`a:${ip}`, AUTH_PER_MIN)));
      reply.code(429).send({ error: 'too many tries, wait a bit' });
      return;
    }
    done();
  };
  // Reads: schedule looks upstream once a day per viewer, keep the
  // bucket wide (120/min) so the wall itself never feels it.
  const READS_PER_MIN = 120;
  const limitReads = (req: FastifyRequest, reply: FastifyReply, done: () => void) => {
    const ip = req.ip ?? 'unknown';
    if (!takeToken(`r:${ip}`, READS_PER_MIN)) {
      reply.header('Retry-After', String(retryAfter(`r:${ip}`, READS_PER_MIN)));
      reply.code(429).send({ error: 'too many requests' });
      return;
    }
    done();
  };

  const viewerOf = (req: FastifyRequest): string | null => {
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const cookie = (req.headers.cookie ?? '')
      .split(';')
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))
      ?.slice(SESSION_COOKIE_NAME.length + 1);
    const token = bearer ?? cookie;
    if (!token) return null;
    const session = db.sessionGet(token);
    if (!session || new Date(session.expiresAt).getTime() <= Date.now()) return null;
    return session.userId;
  };

  const setSession = (reply: FastifyReply, userId: string) => {
    const token = randomToken();
    db.sessionCreate(token, userId, new Date(Date.now() + SESSION_TTL_MS).toISOString());
    reply.header(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}`,
    );
    return token;
  };

  /* ----- health ----- */

  app.get('/api/health', async () => ({
    ok: true,
    serverTime: new Date().toISOString(),
    news: deps.feeds.newsKeySet ? 'live' : 'demo',
  }));

  /* ----- auth ----- */

  app.post('/api/auth/register', { preHandler: limitAuth }, async (req, reply) => {
    const parsed = z
      .object({
        username: z.string().regex(USERNAME_RE, '3-20 letters, digits or underscore'),
        pin: z.string().regex(PIN_RE, '4-8 digits'),
        displayName: z.string().min(1).max(40),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    if (db.userByUsername(parsed.data.username)) return reply.code(409).send({ error: 'username taken' });
    const user = registerUser(db, {
      username: parsed.data.username,
      pin: parsed.data.pin,
      displayName: parsed.data.displayName,
    }, { pinHash: hashPin(parsed.data.pin) });
    if (deps.adminUsername && parsed.data.username === deps.adminUsername) {
      db.userSetAdmin(user.id, true);
    }
    const token = setSession(reply, user.id);
    // The token rides the body too: the client keeps it per account so
    // it can still write that account's saved customizations after the
    // session has moved on (a sign-out mid-flight).
    return { user: { id: user.id, username: user.username, displayName: user.displayName, home: user.home, gridId: user.gridId, isAdmin: db.userById(user.id)?.isAdmin }, token };
  });

  app.post('/api/auth/login', { preHandler: limitAuth }, async (req, reply) => {
    const parsed = z.object({ username: z.string(), pin: z.string() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    const user = db.userByUsername(parsed.data.username);
    if (!user || !verifyPin(parsed.data.pin, user.pinHash)) {
      return reply.code(401).send({ error: 'wrong username or pin' });
    }
    const token = setSession(reply, user.id);
    const grid = db.gridsAll().find((g) => g.kind === 'home' && g.ownerId === user.id);
    return {
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        gridId: grid?.id,
        home: grid ? { x: grid.originX, y: grid.originY } : undefined,
        isAdmin: db.userById(user.id)?.isAdmin,
      },
      // As at register: the token rides the body for the client's
      // per-account shelf writes.
      token,
    };
  });

  app.post('/api/auth/logout', async (req) => {
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const cookie = (req.headers.cookie ?? '')
      .split(';')
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))
      ?.slice(SESSION_COOKIE_NAME.length + 1);
    if (bearer ?? cookie) db.sessionDelete((bearer ?? cookie)!);
    return { ok: true };
  });

  /* ----- me / snapshot ----- */

  app.get('/api/me', async (req) => {
    const uid = viewerOf(req);
    const user = uid ? db.userById(uid) : undefined;
    if (!user) return { user: null };
    const grid = db.gridsAll().find((g) => g.kind === 'home' && g.ownerId === user.id);
    return {
      user: {
        ...user,
        gridId: grid?.id,
        home: grid ? { x: grid.originX, y: grid.originY } : undefined,
      },
    };
  });

  app.get('/api/snapshot', async (req) => {
    return service.snapshot(viewerOf(req));
  });

  /* ----- feeds (cache only, never blocking on upstream) ----- */

  app.get('/api/feeds/news', async () => feedOrEmpty(service.feeds.cached('bingyan.news')));
  app.get('/api/feeds/weather', async () => feedOrEmpty(service.feeds.cached('weather')));

  // The viewer's own timetable: cached per user, private to them.
  app.get('/api/feeds/schedule', { preHandler: limitReads }, async (req, reply) => {
    const uid = viewerOf(req);
    if (!uid) return reply.code(401).send({ error: 'sign in to see your timetable' });
    const periodTable = z.enum(['winter', 'summer', 'cyber']).optional()
      .parse((req.query as { period_table?: string }).period_table);
    return service.feeds.scheduleFor(uid, periodTable);
  });

  /* ----- cards ----- */

  const cardCreateParser = z.object({
    gridId: z.string().optional(),
    cx: z.number().int(),
    cy: z.number().int(),
    wCells: z.number().int().min(1).max(SERVER_MAX_CARD_W),
    hCells: z.number().int().min(1).max(SERVER_MAX_CARD_H),
    kind: z.enum(['news', 'event', 'comment', 'note', 'photo', 'widget']),
    theme: z.string().max(20).optional(),
    look: z.string().max(20).optional(),
    payload: z.record(z.string(), z.string().max(2000)).default({}),
    html: z.string().max(MAX_HTML_BYTES).optional(),
    css: z.string().max(MAX_CSS_BYTES).optional(),
    shaders: z.string().max(MAX_CSS_BYTES).optional(),
    expiresInSeconds: z.number().int().min(MIN_EXPIRES_IN).max(MAX_EXPIRES_IN).optional(),
  });

  app.post('/api/cards', { preHandler: limitWrites }, async (req, reply) => {
    const parsed = cardCreateParser.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    try {
      return { card: service.createCard(viewerOf(req), parsed.data as CardInput) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  const cardPatchParser = z.object({
    cx: z.number().int().optional(),
    cy: z.number().int().optional(),
    wCells: z.number().int().min(1).max(SERVER_MAX_CARD_W).optional(),
    hCells: z.number().int().min(1).max(SERVER_MAX_CARD_H).optional(),
    theme: z.string().max(20).optional(),
    look: z.string().max(20).optional(),
    payload: z.record(z.string(), z.string().max(2000)).optional(),
    html: z.string().max(MAX_HTML_BYTES).nullable().optional(),
    css: z.string().max(MAX_CSS_BYTES).nullable().optional(),
    shaders: z.string().max(MAX_CSS_BYTES).nullable().optional(),
  });

  app.patch('/api/cards/:id', { preHandler: limitWrites }, async (req, reply) => {
    const parsed = cardPatchParser.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    try {
      return { card: service.patchCard(viewerOf(req), String((req.params as { id: string }).id), parsed.data) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.delete('/api/cards/:id', { preHandler: limitWrites }, async (req, reply) => {
    try {
      service.deleteCard(viewerOf(req), String((req.params as { id: string }).id));
      return { ok: true };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/cards/:id/reactions', { preHandler: limitWrites }, async (req, reply) => {
    const parsed = z.object({ emoji: z.string().max(8) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    try {
      return service.react(viewerOf(req), String((req.params as { id: string }).id), parsed.data.emoji);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/reports', { preHandler: limitWrites }, async (req, reply) => {
    const parsed = z.object({ cardId: z.string(), reason: z.string().max(400) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    try {
      return service.report(viewerOf(req), parsed.data.cardId, parsed.data.reason);
    } catch (e) {
      return fail(reply, e);
    }
  });

  /* ----- groups ----- */

  app.post('/api/groups', { preHandler: limitWrites }, async (req, reply) => {
    const parsed = z.object({ name: z.string().min(1).max(40) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    try {
      return service.createGroup(viewerOf(req), parsed.data.name);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/groups/:id/invite', { preHandler: limitWrites }, async (req, reply) => {
    try {
      return service.invite(viewerOf(req), String((req.params as { id: string }).id));
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/invitations/accept', { preHandler: limitWrites }, async (req, reply) => {
    const parsed = z.object({ code: z.string().min(4).max(20) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    try {
      return service.acceptInvite(viewerOf(req), parsed.data.code);
    } catch (e) {
      return fail(reply, e);
    }
  });

  /* ----- widgets ----- */

  app.get('/api/widgets', async (req) => service.widgetsOf(viewerOf(req)));

  /* ----- saved customizations (per signed-in user) ----- */

  app.get('/api/prefs', async (req, reply) => {
    try {
      return { prefs: service.prefsAll(viewerOf(req)) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.put('/api/prefs/:key', { preHandler: limitWrites }, async (req, reply) => {
    const key = String((req.params as { key: string }).key);
    const body = (req.body ?? {}) as { value?: unknown };
    const value = typeof body.value === 'string' ? body.value : JSON.stringify(body.value ?? null);
    try {
      return service.prefSet(viewerOf(req), key, value);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/widgets', { preHandler: limitWrites }, async (req, reply) => {
    const parsed = z.object({
      kind: z.enum(['todo', 'class', 'mark']),
      payload: z.record(z.string(), z.unknown()),
      dueAt: z.string().optional(),
    }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    try {
      return service.widgetCreate(viewerOf(req), parsed.data.kind, parsed.data.payload, parsed.data.dueAt);
    } catch (e) {
      return fail(reply, e);
    }
  });

  /* ----- media ----- */

  app.post('/api/upload', { preHandler: limitWrites }, async (req, reply) => {
    try {
      const uid = viewerOf(req);
      if (!uid) return reply.code(401).send({ error: 'sign in' });
      const file = await req.file({ limits: { fileSize: 5 * 1024 * 1024 } });
      if (!file) return reply.code(400).send({ error: 'multipart file required' });
      const buf = await file.toBuffer();
      const imageUrl = service.storeImage(uid, buf, file.mimetype ?? 'image/jpeg').imageUrl;
      return { imageUrl };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.get('/images/:id', async (req, reply) => {
    try {
      const { mime, bytes } = service.serveImage(viewerOf(req), String((req.params as { id: string }).id));
      reply.header('Content-Type', mime);
      reply.header('Cache-Control', 'private, max-age=3600');
      return reply.send(bytes);
    } catch (e) {
      return fail(reply, e);
    }
  });

  /* ----- admin ----- */

  const adminGuard = (req: FastifyRequest, reply: FastifyReply): string | null => {
    const uid = viewerOf(req);
    if (!uid || !service.isAdmin(uid)) {
      reply.code(403).send({ error: 'admin only' });
      return null;
    }
    return uid;
  };

  app.post('/api/admin/cards/:id/hide', async (req, reply) => {
    if (adminGuard(req, reply) === null) return;
    try {
      return service.setHidden(String((req.params as { id: string }).id), true);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/admin/cards/:id/unhide', async (req, reply) => {
    if (adminGuard(req, reply) === null) return;
    try {
      return service.setHidden(String((req.params as { id: string }).id), false);
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.get('/api/admin/reports', async (req, reply) => {    if (adminGuard(req, reply) === null) return;
    return { reports: service.reportsOpen() };
  });
}

function randomToken(): string {
  // A session token must be unguessable, so it comes from the CSPRNG —
  // Math.random is predictable and would let a token be forged.
  return randomBytes(24).toString('hex');
}

function feedOrEmpty(feed: { payload: unknown; fetchedAt: string } | undefined) {
  return feed ?? { payload: [], fetchedAt: null };
}

export { z };
