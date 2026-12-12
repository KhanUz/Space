// The HTTP server: Fastify serves the REST surface and the built client;
// Socket.IO carries the live updates. One process, one port (idea.md).

import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import { Server } from 'socket.io';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { openDb } from './db.ts';
import { migrate } from './migrate.ts';
import { Service } from './service.ts';
import { registerRoutes } from './routes.ts';
import { registerLive, getEmitter } from './live.ts';
import { Feeds } from './feeds.ts';

// The repo's .env, loaded before anything reads process.env. Values the
// environment already carries win (a test harness passes its own), so
// `node --env-file` callers and run-all.mjs keep behaving as before.
// Optional: a container runs with none, which is fine, everything in it
// has a default.
const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env');
try {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined && m[2] !== '') process.env[m[1]] = m[2];
  }
} catch {
  /* no .env: the environment is the whole config */
}

const dir = path.dirname(fileURLToPath(import.meta.url));

const config = {
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '0.0.0.0',
  dataDir: process.env.DATA_DIR ?? path.resolve(dir, '../../../data'),
  distDir: process.env.DIST_DIR ?? path.resolve(dir, '../../../dist/client'),
};

mkdirSync(config.dataDir, { recursive: true });

const db = openDb(path.join(config.dataDir, 'todaywall.db'));
migrate(db);

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

await app.register(fastifyStatic, { root: config.distDir, prefix: '/' });
await app.register(fastifyMultipart, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

const io = new Server(app.server, { cors: { origin: true } });
const feeds = new Feeds(db);
registerLive(io, db, feeds);
const service = new Service(db, feeds, getEmitter());

registerRoutes(app, { db, feeds, service, adminUsername: process.env.ADMIN_USERNAME });
feeds.start();

await app.listen({ port: config.port, host: config.host });
app.log.info(`today wall on http://${config.host}:${config.port}`);
