// Seed: demo data for a fresh server (PLAN.md M6). Run once after boot:
//   node scripts/seed.mjs
//  Creates admin/user (PIN 1234) — admin is the platform admin, user an
// ordinary visitor — plus a group with a shared grid, notes, and
// public comments — one expiring within two minutes so expiry is visible.

import { DatabaseSync } from 'node:sqlite';
import { scryptSync, randomBytes } from 'node:crypto';
// The server module defines the same schema with types; the plain SQL text
// is re-declared here so the seed can prepare a fresh file without booting
// the server. Keep both in step (db.ts SCHEMA).
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdirSync } from 'node:fs';

const dataDir = process.env.DATA_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data');
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'todaywall.db'));
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA journal_mode = WAL');
db.exec(`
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
`);

const now = () => new Date().toISOString();
const hash = (pin) => {
  const salt = randomBytes(16);
  const h = scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('hex')}$${h.toString('hex')}`;
};

function user(username, displayName, x, y, admin = false) {
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) return existing.id;
  const id = crypto.randomUUID();
  db.prepare(
    'INSERT INTO users (id, username, display_name, pin_hash, home_x, home_y, is_admin, created_at) VALUES (?,?,?,?,?,?,?,?)',
  ).run(id, username, displayName, hash('1234'), x, y, admin ? 1 : 0, now());
  const gridId = `home:${id}`;
  db.prepare(
    `INSERT OR IGNORE INTO grids (id, kind, owner_id, origin_x, origin_y, w, h, internal, created_at)
     VALUES (?, 'home', ?, ?, ?, 8, 8, 1, ?)`,
  ).run(gridId, id, x, y, now());
  db.prepare('INSERT OR IGNORE INTO grid_access (grid_id, user_id, role) VALUES (?,?,?)').run(gridId, id, 'owner');
  return id;
}

function card(gridId, kind, cx, cy, w, h, payload, author, expiresIn = null, theme = null, look = null) {
  const expires = expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;
  db.prepare(
    `INSERT INTO cards (id, grid_id, cx, cy, w_cells, h_cells, kind, theme, look, payload, author_id, created_at, updated_at, expires_at, hidden)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
  ).run(crypto.randomUUID(), gridId, cx, cy, w, h, kind, theme, look, JSON.stringify(payload), author, now(), now(), expires);
}

// ---- the world ----
if (!db.prepare("SELECT id FROM grids WHERE kind = 'public'").get()) {
  db.prepare(
    `INSERT INTO grids (id, kind, origin_x, origin_y, w, h, internal, created_at)
     VALUES ('grid:public', 'public', -10000, -10000, 20000, 20000, 1, ?)`,
  ).run(now());
}

// The two demo accounts (PLAN 6.9): the admin owns the public wall —
// it is read-only for everyone else — and `user` is an ordinary
// visitor with a home wall. Both sign in with PIN 1234.
const admin = user('admin', 'Admin', 0, 0, true);
const demoUser = user('user', 'User', 72, 24);
// Three more for the group wall: each an ordinary visitor near the
// others, so their homes show as a little cluster around the group.
const cara = user('cara', 'Cara', 96, 40);
const dana = user('dana', 'Dana', 96, 8);
const evan = user('evan', 'Evan', 48, 40);
const alice = admin;   // the suites' older name for the admin
const bob = demoUser;  // and for the ordinary user

// Friend group between the homes.
const groupId = crypto.randomUUID();
db.prepare('INSERT OR IGNORE INTO groups (id, name, owner_id, invite_code, created_at) VALUES (?,?,?,?,?)')
  .run(groupId, 'demo pair', alice, 'demo42', now());
db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, role) VALUES (?,?,?)').run(groupId, alice, 'owner');
db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, role) VALUES (?,?,?)').run(groupId, bob, 'member');
for (const member of [cara, dana, evan]) {
  db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, role) VALUES (?,?,?)').run(groupId, member, 'member');
}
db.prepare(
  `INSERT OR IGNORE INTO grids (id, kind, origin_x, origin_y, w, h, group_id, internal, created_at)
   VALUES (?, 'group', ?, ?, 12, 8, ?, 0, ?)`,
).run(`group:${groupId}`, 24, -24, groupId, now());

const pub = 'grid:public';

// Public wall: a story, an event, comments — one expiring in 2 minutes.
card(pub, 'note', -5, 0, 2, 1, { title: 'Welcome to Today Wall', body: 'Drag to pan, scroll to zoom.\nZoom out for the public wall.' }, alice);
card(pub, 'event', 0, 0, 1, 1, { time: 'Fri 19:00', title: 'Winter concert', place: 'Main hall', body: 'Six campus bands, one night.' }, alice);
card(pub, 'comment', 2, 0, 1, 1, { author: 'a student', expires: 'expires in 2h', body: 'Is anyone going to the concert?' }, bob, 2 * 3600);
card(pub, 'comment', 3, 0, 1, 1, { author: 'alice', expires: 'expires soon', body: 'Watch this one disappear…' }, alice, 120);
card(pub, 'news', -5, -2, 1, 1, { source: 'Bingyan', time: '1d', title: 'Demo placeholder news', body: 'The server replaces this with real campus news when BINGYAN_API_KEY is set.' }, alice);

// The load check: 500 seeded cards over the public wall, clear of the
// demo cells near the origin (which keep their places for the booth).
// The booth never shows all of them at once, but pan and snapshot must
// stay smooth with them in the world (PLAN.md M6). LOAD=0 skips them,
// which is how the unseeded baseline for DECISIONS.md is measured.
if (process.env.LOAD !== '0') {
  let cx = -34, cy = -14; // south-west of the demo cells, which start at (-5, -2)
  let placed = 0;
  for (let i = 0; placed < 500; i++) {
    const author = i % 3 === 0 ? bob : alice;
    const kinds = ['note', 'comment', 'news'];
    const kind = kinds[i % 3];
    const payload = kind === 'news'
      ? { source: 'Bingyan', time: `${(i % 20) + 1}h`, title: `Load card ${i}`, body: 'Seeded for the pan and snapshot load check.' }
      : { author: i % 2 ? 'alice' : 'bob', title: `Note ${i}`, body: 'Line one of a seeded card.\nLine two, so it has a height.' };
    card(pub, kind, cx, cy, 1, 1, payload, author, kind === 'comment' ? 7 * 24 * 3600 : null);
    placed++;
    cx += 2;
    if (cx > 34) { cx = -34; cy += 2; } // rows advance one way; no cell repeats
    // The demo cells around the origin keep their places: (-6..4)×(-3..1)
    // belongs to them, so a load row skips straight past that band.
    if (cx >= -6 && cx <= 4 && cy >= -3 && cy <= 1) cx = 6;
    if (cx > 34) { cx = -34; cy += 2; }
  }
}

// Alice's private wall.
const aliceHome = `home:${alice}`;
card(aliceHome, 'widget', 0, 0, 1, 1, { theme: 'sunny', title: 'Weather', value: '22°', lines: 'Clear\nWind 2 m/s' }, alice, null, 'sunny', 'plain');
card(aliceHome, 'widget', 1, 0, 1, 1, { look: 'classes', title: 'Next class', now: '14:00', lines: '10:00|Linear algebra|B204\n14:00|Databases|A118' }, alice, null, null, 'classes');
card(aliceHome, 'note', 0, 1, 2, 1, { title: 'Today', body: 'Booth demo at 14:30\nCharge the phones' }, alice);

// Group grid: a shared note and a plan.
card(`group:${groupId}`, 'note', 0, 0, 2, 1, { title: 'Booth plan', body: 'alice: 10:00-14:30\nbob: 14:30-16:30\nvisitor passes: 50' }, alice);
card(`group:${groupId}`, 'comment', 0, 1, 1, 1, { author: 'bob', expires: 'expires in 1h', body: 'See you at the booth!' }, bob, 3600);
// One card from each of the newer members, so the shared wall reads
// as a group effort from the start.
card(`group:${groupId}`, 'note', 2, 0, 1, 1, { title: 'Cara', body: 'poster design drafts tonight' }, cara);
card(`group:${groupId}`, 'comment', 3, 0, 1, 1, { author: 'dana', expires: 'expires in 3h', body: 'I can print the passes at 9.' }, dana, 3 * 3600);
card(`group:${groupId}`, 'note', -2, 1, 2, 1, { title: 'Evan', body: 'charging cables ×4, spare keyboard' }, evan);

const counts = {
  users: db.prepare('SELECT COUNT(*) c FROM users').get().c,
  grids: db.prepare('SELECT COUNT(*) c FROM grids').get().c,
  cards: db.prepare('SELECT COUNT(*) c FROM cards').get().c,
  loadCards: process.env.LOAD === '0' ? 0 : 500,
};
console.log('seeded:', JSON.stringify(counts));
