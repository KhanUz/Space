# PLAN.md — Build Plan for Today Wall

This file is the execution plan for AI agents building Today Wall. Read it together with `idea.md` (the product spec). If the two disagree, `idea.md` wins on product questions and this file wins on process questions.

## 0. Mission and context

- **Product:** Today Wall — a spatial campus wall. Public wall (news, events, expiring comments) when zoomed out; private wall (widgets, notes, photos, adaptive themes) at the user's home coordinates; friend groups get shared grids. Full spec in `idea.md`.
- **Hard deadline:** submission repo must be pushed by **Dec 12, 24:00** (submission opens Dec 11). Booth demo is **Dec 13, 14:30**. Today is Dec 8. Budget: ~4 working days.
- **Deliverable:** a public GitHub repo that runs with the instructions in the root `README.md`, and a demo that works on two phones.

### Required repository layout (competition rule)

```
README.md            # 必须包含: 如何部署 (how to deploy)
src/
  README.md          # 必须包含: 实现说明 (implementation notes)
  server/            # Fastify + Socket.IO + SQLite backend
  client/            # Vite + TS frontend
  shared/            # types shared by server and client
product/
  README.md          # 必须包含: PRD 文档
  (optional: user-flow, UI mockups)
```

Everything you create lives under this layout. Do not put code outside `src/`, do not rename folders.

## 1. Decisions already made — do not relitigate

| Decision | Value |
| --- | --- |
| Backend | Node + TypeScript, **one process**: Fastify (REST + static) + Socket.IO (live) + better-sqlite3 (WAL) + Zod (validation) |
| No SpacetimeDB, no Postgres, no Redis, no separate worker | SQLite file at `data/wall.db`; cron jobs in-process |
| Frontend | Vite + TypeScript. **Canvas 2D** world layer + **real DOM cards** layered above. No PixiJS in MVP, no html2canvas rendering |
| Zoom model | Navigation, not magnification. Two views (public ↔ private) with an animated camera transition. No continuous zoom |
| Auth | Username + 4–8 digit PIN (scrypt-hashed), session token in httpOnly cookie, also accepted as Bearer token for sockets |
| Language | All UI text and code comments in English; UI copy may be bilingual (EN + 中文) where it helps the demo |
| Node | Node 26, npm (pnpm is NOT installed). No monorepo tooling: one `package.json`, plain `tsc` for server, Vite for client |

### Dependencies whitelist

Server: `fastify`, `@fastify/static`, `@fastify/multipart`, `socket.io`, `better-sqlite3`, `zod`, `sharp`, `node-cron`. Client: `socket.io-client`, `qrcode`. Dev: `typescript`, `vite`, `@types/*`, `eslint` + one config, `concurrently`. Nothing else without writing the reason in `DECISIONS.md`.

## 2. Environment facts

- Working dir `/data/Projects/Bingyan`, git repo, `gh` authenticated (account `KhanUz`). Create the GitHub repo early and push every milestone.
- `.env` exists and is **not committed** — add `.gitignore` first (`.env`, `node_modules/`, `dist/`, `data/`, `uploads/`). Never read, print, or copy `.env` values into code or docs.
- `.env` currently holds `ai_kei=sk_...` which is **not** a Bingyan key. A Bingyan key (`by...`, from open.bingyan.net/keys) must be provided by the user as `BINGYAN_API_KEY`. The app must run fully without it (feeds degrade gracefully).
- Ports: dev runs Vite on 5173 proxying `/api` and `/socket.io` to 3000; production serves everything from one process on `PORT` (default 3000).

## 3. Upstream API rules (Bingyan Open Platform)

The server is the **only** caller. Browsers must never call these hosts directly (CORS allows only `open.bingyan.net`).

- Base: `https://open-api.bingyan.net`, header `Authorization: Bearer ${BINGYAN_API_KEY}`.
- Used endpoints:
  - `GET /v1/hot/posts?page=1&page_size=10` → campus news cards. Scope `hot:public:read`. **Limit 30/min.**
  - `GET /v1/me` → key health check at startup. Scope `profile:self:read`.
  - (Deferred: `/v1/schedule/days`, per-user timetable, 60/min — only usable for the key's own account, so manual timetable entry is the MVP path.)
- Account-wide limit: **240 calls/min across all endpoints**. Implementation: one poller loop per feed, news every 60s, exponential backoff on `429`/`503` honoring `Retry-After`; serve everything else from the `feeds` table cache.
- Failure policy: log, keep last good data, never crash, never block a user request on an upstream call.

Weather: Open-Meteo `https://api.open-meteo.com/v1/forecast?latitude=30.59&longitude=114.30&current=temperature_2m,weather_code` (Wuhan). No key. Poll every 15 min, cache in `feeds`.

## 4. Contracts — write these first, then parallelize

### 4.1 SQLite schema (`src/server/db.ts`, single migration function, idempotent)

```sql
users(id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL,
      pin_hash TEXT NOT NULL, home_x INTEGER NOT NULL, home_y INTEGER NOT NULL,
      is_admin INTEGER DEFAULT 0, last_seen INTEGER, created_at INTEGER);
sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
grids(id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('public','home','group')),
      owner_id TEXT, origin_x INTEGER NOT NULL, origin_y INTEGER NOT NULL,
      w INTEGER NOT NULL, h INTEGER NOT NULL, group_id TEXT, created_at INTEGER);
grid_access(grid_id TEXT, user_id TEXT, role TEXT NOT NULL CHECK(role IN ('view','edit','owner')),
      PRIMARY KEY(grid_id, user_id));
groups(id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL, created_at INTEGER);
group_members(group_id TEXT, user_id TEXT, role TEXT NOT NULL, PRIMARY KEY(group_id, user_id));
cards(id TEXT PRIMARY KEY, grid_id TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL,
      w INTEGER NOT NULL DEFAULT 2, h INTEGER NOT NULL DEFAULT 1,
      kind TEXT NOT NULL,               -- news|event|comment|note|photo|widget
      theme TEXT NOT NULL DEFAULT 'default', variant TEXT NOT NULL DEFAULT 'day',
      payload TEXT NOT NULL,            -- JSON: slot values {title, body, time, place, imageUrl...}
      author_id TEXT NOT NULL, created_at INTEGER, updated_at INTEGER,
      expires_at INTEGER,               -- NULL = does not expire
      hidden INTEGER DEFAULT 0);
widget_items(id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
      kind TEXT NOT NULL,               -- todo|class|mark
      payload TEXT NOT NULL, due_at INTEGER, done INTEGER DEFAULT 0, created_at INTEGER);
reactions(id TEXT PRIMARY KEY, card_id TEXT NOT NULL, user_id TEXT NOT NULL,
      emoji TEXT NOT NULL, created_at INTEGER, UNIQUE(card_id, user_id, emoji));
reports(id TEXT PRIMARY KEY, card_id TEXT NOT NULL, reporter_id TEXT NOT NULL,
      reason TEXT, status TEXT DEFAULT 'open', created_at INTEGER);
feeds(source TEXT PRIMARY KEY, payload TEXT NOT NULL, fetched_at INTEGER);
images(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, mime TEXT NOT NULL,
      bytes INTEGER NOT NULL, path TEXT NOT NULL, created_at INTEGER);
```

Indexes: `cards(grid_id, x, y)`, `cards(expires_at)`, `cards(hidden)`, `grid_access(user_id)`. UUIDs via `crypto.randomUUID()`.

### 4.2 Coordinate model (`src/shared/coords.ts`)

- World = integer cell plane. Public grid: id `public`, origin 0,0, effectively unbounded (treat as ±10000).
- Home grid: 8×8 cells, assigned on register by spiral search from (0,0) for a free 8×8 region; stored as its own `grids` row + `grid_access(owner)`.
- Group grid: 12×8 cells placed midway between members' homes (round to free region), created with the group.
- Placement rule: a card's rect must fit fully inside its grid and must not overlap an existing non-expired card in that grid (checked server-side).

### 4.3 REST API (`src/server/routes/*.ts`, all JSON, cookie auth; 401/403 on failure)

```
POST /api/auth/register {username, pin, displayName} → 200 {user}
POST /api/auth/login    {username, pin}              → 200 {user} + cookie
POST /api/auth/logout
GET  /api/me → {user, home:{x,y}}
GET  /api/snapshot?x0&y0&x1&y1 → {grids:[...visible], cards:[...visible]}   # permission-filtered
POST /api/cards   {gridId?, x, y, kind, payload, expiresInSeconds?}       # gridId default 'public'
PATCH /api/cards/:id {payload?, x?, y?, variant?}
DELETE /api/cards/:id
POST /api/cards/:id/reactions {emoji}
POST /api/reports {cardId, reason}
POST /api/groups {name} → {group, grid, inviteCode}
POST /api/groups/:id/invite → {code}          # owner only
POST /api/invitations/accept {code, role?}    # joins group, returns grid + placement
GET/POST/PATCH/DELETE /api/widgets...          # widget_items CRUD for /me
POST /api/upload (multipart, ≤5MB, image/*)   → {imageUrl: "/images/:id"}
GET  /images/:id                               # permission-checked stream, Cache-Control private
GET  /api/feeds/news, GET /api/feeds/weather   # served from feeds cache
POST /api/admin/cards/:id/hide                 # is_admin
GET  /api/admin/reports                        # is_admin
GET  /api/health → {ok:true}
```

### 4.4 Socket.IO events (`src/server/live/rooms.ts`)

Client→server: `join {gridIds: string[]}` (≤20), `leave {gridIds}`.
Server→client (each event carries `{gridId}`; sent **only** to sockets permitted to read that grid):

- `card:created {card}` / `card:updated {card}` / `card:deleted {id, gridId}`
- `card:expired {id, gridId}` — emitted by the expiry sweep
- `presence {gridId, users: [{id, displayName}]}` — on join/leave/disconnect
- `feed:updated {source, payload}` — news/weather push

Room naming: `grid:<id>`. On connect, socket auth from cookie or `auth.token`; reject unauthenticated sockets from joining anything but `grid:public`.

### 4.5 Permission module (`src/server/permissions.ts`) — the single source of truth

```ts
canRead(userId, gridId): boolean   // public: true; home/group: row in grid_access
canWrite(userId, gridId): boolean  // public: any authed user (rate-limited); home: owner or role edit; group: role edit
visibleGridIdsFor(userId): string[] // drives snapshot + room joins
```

Every route, every socket emission, and the image route call these functions. No permission logic anywhere else. This module gets unit tests before anything else is built.

## 5. Milestones

Work strictly in order. Do not start a milestone before the previous one's verification passes. Commit and push after each milestone (conventional commits: `feat(m1): ...`).

### M0 — Skeleton and repo compliance (half day)

1. `.gitignore` first; create GitHub repo (`gh repo create Today-Wall --public`) and push skeleton.
2. Tooling: `tsconfig` (strict), Vite + vanilla TS client, `concurrently` dev script, `npm run check` = `tsc --noEmit` + eslint.
3. Server skeleton: Fastify on 3000, `/api/health`, serves `dist/` if present; SQLite open + migration run; Socket.IO attached.
4. Client skeleton: full-screen `<canvas>` + camera module (world↔screen transform, pan by drag, animated `flyTo(x,y)`), drawing a static demo grid.
5. Write the three required READMEs as stubs (root: deploy; `src/`: implementation notes; `product/`: PRD placeholder).

**Done when:** `npm run dev` opens the canvas with pannable grid at `localhost:5173`; `curl localhost:3000/api/health` → `{"ok":true}`; `npm run check` passes; repo layout matches §0; pushed.

### M1 — Vertical slice: auth, homes, live public cards (day 1)

1. Auth routes + scrypt + sessions; register assigns home grid (spiral search).
2. `permissions.ts` + unit tests (`node --test`): public readable by all; private grid invisible to non-member — **write these tests before the routes that use them**.
3. Snapshot route + cards CRUD with Zod validation (position inside grid, no overlap, expiry clamp 1min–7d, payload size limits).
4. Socket join/leave + `card:*` broadcasts with per-socket permission filtering; presence for home grids.
5. Client: login/register screen (shell DOM), composer bottom sheet, public cards as DOM cards over canvas, live insert/delete handling.

**Done when:** `node scripts/verify-m1.mjs` passes — it must: register two users (A, B) via HTTP, open two socket connections, have A post to `grid:public`, and assert B receives `card:created` while a third anonymous socket receives it too; then A posts to A's home grid and asserts B does **not** receive it and snapshot for B excludes it. Two browser tabs also show the live behavior manually.

### M2 — The wall feels real (day 2)

1. Expiry sweep (`node-cron` every 5s + read-time `expires_at > now` filter) + `card:expired` broadcast; client plays a fade-out animation in the final 10s using server-synced clock (`GET /api/health` returns `serverTime`).
2. Two-view camera: public view ↔ home view with animated transition (`flyTo` home marker, public cards fade out, home grid fades in). Back gesture/button returns to public.
3. LOD rendering: in public view homes = house markers, cards = compact standard cards (cap ~120 mounted DOM nodes; cull by viewport); in home view full cards. Canvas draws grid, markers, glow borders; batched draws, `devicePixelRatio` aware, rAF loop with dirty flag.
4. Reactions + presence glow (online friends' homes glow gold).
5. Mobile: touch pan, tap targets ≥40px, composer as bottom sheet. Test on a real phone via LAN IP.

**Done when:** a comment with 60s expiry posted by A disappears on B's screen at the same moment; camera transition plays smoothly (no layout thrash in devtools performance panel); phone test passed; `verify-m1` still passes.

### M3 — Private wall: widgets, themes, photos (day 3 morning)

1. Widgets CRUD + rendering inside home grid: todo (checkable), class (timetable, manual entry), mark (exam countdown), weather (from feeds cache).
2. Theme system: per-kind CSS in `src/client/themes/`, variants via class `plate--{sunny|rainy|cloudy|night|...}` + CSS variables; server computes variant from signals (weather feed + hour of day) on card create/update and pushes `card:updated`; transition is a CSS cross-fade.
3. Photo upload: client resize to ≤1600px (canvas), server `sharp` re-encode, store under `data/uploads/`, serve permission-checked. Photo cards in home + group grids.
4. Export: `GET /api/export?gridId=` later — for MVP a client-side "save wall as PNG" via `html-to-image` on the card layer composited with the canvas (nice-to-have; cut first if behind).

**Done when:** changing `feeds.weather` triggers a visible plate variant change without reload; widgets persist across restart; photo upload works from a phone camera; two accounts still cannot read each other's private widgets (re-run permission tests).

### M4 — Friend groups (day 3 afternoon)

1. Groups: create (creates group grid midway between members), invite code + QR (client renders `qrcode` into canvas), accept flow (joins grid, sees placement).
2. Group grid rendering: shared cards live for members; locked outline + group name for non-members; member presence shown inside grid view.
3. Client: group entry from a list ("my groups"), camera `flyTo` group grid.

**Done when:** `scripts/verify-m4.mjs` — A creates group, invites B, B accepts, B posts a note to the group grid, A receives it live; anonymous socket receives nothing; non-member C's snapshot shows only the locked outline. Manual: QR invite scanned by a second phone.

### M5 — Feeds, admin, polish (day 4 morning)

1. Bingyan integration per §3: startup key check via `/v1/me`, news poller → `cards` upsert (kind `news`, dedupe by upstream id stored in payload), `feed:updated` push. Weather poller. Everything cached; app runs fine with both feeds down.
2. Admin: `ADMIN_USERNAME` env makes that user admin; report button on public cards; admin page (simple table) listing reports with hide/unhide; hidden cards filtered everywhere.
3. Rate limits: per-user posting (e.g. 10 public cards/min, 30 reactions/min) in-memory.
4. Polish pass: empty states, loading states, error toasts, favicon, meta tags, bilingual copy, calm visual pass over card CSS (§ Visual Language of idea.md).

**Done when:** news cards appear on the public wall from real Bingyan data (or graceful banner if no key); report → admin hide works; rate limiter rejects spam with 429; visual pass reviewed on phone.

### M6 — Deploy, docs, rehearsal (day 4 → submission)

1. `Dockerfile` (multi-stage: build client, install prod deps, run server; volume for `data/`), `docker-compose.yml` optional. Deploy to the user's server (ask them), verify from a phone **on mobile data**, not Wi-Fi.
2. Seed script `scripts/seed.mjs`: demo users alice/bob (PIN 1234), a group with notes+photos, 5 public comments (one expiring in 2 min), news cards from cache or fixtures.
3. Docs final: root `README.md` (deploy: local + Docker + env vars), `src/README.md` (实现说明: architecture diagram, permission model, socket protocol, theme pipeline), `product/README.md` (PRD: extract from `idea.md` + user flow).
4. Performance check: seed 500 public cards, measure pan FPS and snapshot latency (<150ms), fix the worst offender only.
5. Rehearsal checklist in `product/demo.md`: booth script (60s: open wall → invite by QR → tiles glow → post "Good luck on your exam!" 1-min expiry → it fades → zoom to news), fallback plan (laptop + hotspot), pre-flight checklist.

**Done when:** fresh clone + `docker run` works with only env vars; two phones demo the full scenario; repo pushed; submission link ready before Dec 12 24:00.

## 6. Cut list (in order, if behind schedule)

Cut freely: export as PNG → calendar/class widget → admin UI (keep report endpoint + SQL check) → reactions → marks widget.
Never cut: live two-user sync, expiry, permission tests, QR invite + glow, touch support, deployment verification from a phone, the three required docs.

## 7. Working rules for agents

1. **Verify before claiming done.** Every milestone has a `Done when` — run it, show output. `npm run check` must pass before any commit.
2. **Small commits, push often.** One logical change per commit; never commit `.env`, `data/`, or `uploads/`.
3. **Stay in scope.** If a task reveals a product question, write it in `DECISIONS.md` with your recommended answer and pick the conservative option; do not redesign.
4. **Permission changes are security changes:** after touching `permissions.ts`, routes, or socket filtering, re-run all `scripts/verify-*.mjs` and the permission unit tests — the two-account leak test is mandatory.
5. **Timebox.** If a task exceeds its milestone budget, stop, record it in `BLOCKERS.md`, and fall to the cut list rather than polishing.
6. **Phone checks are real checks.** After M2 and M6, verification includes opening the app on a physical phone (ask the user to do it; do not assume).
7. **No user text as HTML.** All user content renders via `textContent` / frameworks' default escaping. No `innerHTML` with user data, ever. Photos only through `/images/:id`.
8. Ask the user (don't guess) when you need: the Bingyan API key, a deployment server, or a decision recorded in `DECISIONS.md`.
