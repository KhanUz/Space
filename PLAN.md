# PLAN.md — Build Plan for Today Wall

Execution plan for AI agents building Today Wall. Read together with `idea.md` (product spec). If the two disagree, `idea.md` wins on product questions and this file wins on process questions.

**Revision 3 (Dec 10).** Changes from rev 2: SQLite replaces MongoDB
again — `node:sqlite` in one container, one volume; the reasoning lives
in `DECISIONS.md` (D1). Read "MongoDB", `MONGODB_URI` and "mongo:7" as
SQLite / `DATA_DIR` / no second container.

## 0. Mission and context

- **Product:** Today Wall — a spatial campus wall. Public wall (news, events, expiring comments) when zoomed out; private wall (widgets, notes, photos, adaptive HTML themes) at the user's home coordinates; friend groups get shared grids. Full spec in `idea.md`.
- **Deadlines:** submission opens **Dec 11**, repo must be pushed by **Dec 12, 24:00**. Booth demo **Dec 13, 14:30**. Today is **Dec 8** — 4 working days.
- **Deliverable:** a public GitHub repo that runs from the root `README.md` instructions, and a two-machine booth demo (PC only: a mouse and a keyboard, no touch).
- **Post-hackathon:** development continues (Phase 2, §8). Architecture choices favor a clean upgrade path over one-shot shortcuts.

### Required repository layout (competition rule)

```
README.md            # 必须包含: 如何部署 (how to deploy)
src/
  README.md          # 必须包含: 实现说明 (implementation notes)
  server/            # Fastify + Socket.IO + MongoDB backend
  client/            # Vite + TS frontend (canvas world + HTML-in-canvas cards)
  shared/            # types shared by server and client
product/
  README.md          # 必须包含: PRD 文档
docs/                # research notes (shape-research.md lives here)
scripts/             # verify-*.mjs, seed.mjs
```

Everything lives under this layout. Do not put code outside `src/`, do not rename folders. Root-level config files (`package.json`, `tsconfig.json`, `vite.config.ts`, `PLAN.md`, `.gitignore`) are already in place and stay.

## 1. Decisions already made — do not relitigate

| Decision | Value |
| --- | --- |
| Backend | Node + TypeScript, **one process**: Fastify (REST + static) + Socket.IO (live) + **MongoDB** (official `mongodb` driver, no ODM) + Zod (validation) |
| MongoDB | Dev via Docker (`mongo:7` on `localhost:27017`); prod via `MONGODB_URI`. TTL indexes handle card expiry |
| Cell system | **Golden-ratio rectangle cells, 162×100 world units** (`src/shared/coords.ts`). Research in `docs/shape-research.md`. Users select and merge cells into larger cards |
| Rendering | **HTML-in-Canvas native API** (Chrome 157+) as primary card renderer; **DOM-overlay fallback** for Firefox/Safari. World layer is **Canvas 2D** (no WebGL — this device has no GPU) |
| Card content | Card markup is HTML+CSS shared by both render paths. MVP: tool-provided HTML templates. User-authored HTML: private wall + group grids only, sanitized (§6.6); public wall gets templates until moderation tooling exists (Phase 2) |
| Zoom model | Navigation, not magnification. Two views (public ↔ private) with an animated camera transition; free zoom only for navigation between views |
| Auth | Username + 4–8 digit PIN (scrypt), session token in httpOnly cookie, also Bearer for sockets |
| User API keys | **Stored on the user's device (localStorage)**, never on the server. Calls go through a server proxy with SSRF guards (§6.7). Keyless APIs are built-in server functions |
| Language | UI text and code comments in English; UI copy may be bilingual (EN + 中文) where it helps the demo |
| Tooling | Node 26, npm (no pnpm), one `package.json`, `tsc --noEmit` type check, Vite for client. **No GPU on this device** — Canvas 2D everywhere, headless tests run with software rendering |

### Dependencies whitelist

Server: `fastify`, `@fastify/static`, `@fastify/multipart`, `socket.io`, `mongodb`, `zod`, `sharp`, `node-cron`, `dompurify` (+ `jsdom` for server-side sanitize). Client: `socket.io-client`, `qrcode`. Dev: `typescript`, `vite`, `@types/*`, `eslint` + one config, `concurrently`. Nothing else without a written reason in `DECISIONS.md`.

## 2. Environment facts

- Working dir `/data/Projects/Bingyan`, git repo, `gh` authenticated (account `KhanUz`). Create the GitHub repo early and push every milestone.
- **M0 is done** (commit `22c9de2`): `.gitignore`, package.json, tsconfig (strict), vite config, canvas skeleton (`src/client/`), `src/shared/coords.ts`, camera with pan/zoom/inertia/`flyTo`, `SpatialIndex` chunk system, demo blocks, `docs/shape-research.md`. `npm run check` and `npm run build` pass.
- `.env` is gitignored; never read, print, or copy its values. `BINGYAN_API_KEY` (`by...`) must come from the user; the app runs fully without it.
- **No GPU**: Chrome falls back to software rasterization. Never require WebGL. In headless tests pass `--disable-gpu` and expect slower paints; set generous timeouts. If an html-in-canvas test fails here, verify on the user's Chrome 157+ browser before concluding the code is wrong.
- Docker is installed — use it for MongoDB. If Docker is unavailable at some point, all server code must still type-check and unit tests (permission logic) must run without a DB.
- Ports: dev Vite on 5173 proxying `/api` and `/socket.io` to 3000; prod serves everything from one process on `PORT` (default 3000).

## 3. Upstream API rules (server is the only caller)

Browsers never call third-party API hosts directly (CORS + key safety + rate limits).

- **Bingyan Open Platform** — `https://open-api.bingyan.net`, `Authorization: Bearer ${BINGYAN_API_KEY}`:
  - `GET /v1/hot/posts?page=1&page_size=10` → campus news cards. Scope `hot:public:read`. **30/min.**
  - `GET /v1/me` → startup key health check.
  - Account-wide cap **240/min**. One poller per feed, news every 60s, back off on 429/503 honoring `Retry-After`. Serve everything else from the `feeds` collection cache. Failure policy: log, keep last good data, never block a user request on an upstream call.
- **Built-in keyless integrations** (server functions, no key needed):
  - Weather: Open-Meteo, Wuhan (`latitude=30.59&longitude=114.30`), poll 15 min.
  - Time-of-day: computed locally, no network.
  - These are exposed to card themes as named signals (§6.7) so templates can bind "just call it and use it".

## 4. Rendering architecture (the core of this project)

### 4.1 Three layers

1. **World layer — Canvas 2D.** The cell grid, cell highlights during selection, home markers, group outlines, glow borders, presence dots, weather effects. No WebGL. The grid is part of the wall, not of the screen: a line on every cell corner, so it moves when the wall is panned and its lines come closer together when the wall is zoomed out, and the cards always sit exactly between the lines.
2. **Card layer — HTML-in-Canvas (primary).** Cards are real DOM elements **children of the `<canvas>`** with `drawable` attribute; the canvas carries both `content="drawable"` and `layoutsubtree` (compat with Chromium ≤156). Render loop: on `paint` event and on camera changes, `ctx.reset()` then `ctx.drawElementImage(el, x, y, w, h)` per visible card using world→screen coords; the 2D context auto-syncs hit testing. Content edits trigger cheap re-snapshots via the paint event's `changedElements`.
3. **Shell layer — plain DOM above the canvas.** Login, composer, editor dialogs, menus, toasts, HUD.

### 4.2 Fallback path (must ship first)

Feature detect: `const NATIVE = 'drawElementImage' in CanvasRenderingContext2D.prototype`. The same card DOM (templates, CSS themes) renders as a **DOM overlay**: a world-container div transformed by the camera, cards positioned inside it. Both paths consume the same `CardView` component markup — write cards once. The fallback is the guaranteed-to-work demo path; the native path is an enhancement.

### 4.3 Known constraints to encode, not discover later

- `drawElementImage` draws the **last snapshot** — pan/zoom are cheap blits, but scaling a snapshot past ~1.5× softens. Mitigation (decided Dec 9): the canvas bitmap stays **1:1 with CSS pixels**, with no devicePixelRatio scaling. Chrome lays out the canvas's children at the bitmap size, so a sharper bitmap changes how cards wrap their text and how large their text looks. Accept softness at high zoom; never re-layout per frame.
- A card Chrome has not painted has no picture to draw: `drawElementImage` throws `InvalidStateError: No cached paint record for element`, and the rest of that frame is not drawn. On the canvas path every card must stay painted: never `visibility: hidden` or `display: none` on a card (a card that is off screen is simply not drawn; hide one with opacity instead). Measured Dec 9 on Chrome 158: the first frame, panning, zooming, a new card, replaced content, moving cards between canvas and layer and switching walls all paint without this error.
- Reading pixels back from the canvas is unreliable on this device: drawing the canvas into another canvas and calling `getImageData` returns wrong values in headless Chrome without a GPU, although the screen itself is correct. Tests compare screenshots instead. Anything that exports the wall as pixels ("export as PNG" on the cut list) must be checked on a machine with a GPU.
- Only **direct children** (Chrome 157: any `drawable` descendant) can be drawn — keep one wrapper element per card as the canvas child, content nested inside.
- CSS transforms on the source element are ignored for drawing — never animate card DOM transforms; animate content (opacity, colors) instead, and let the camera own position.
- DOM writes inside the paint event apply next frame — content updates are fire-and-forget, no same-frame feedback loops.
- Cross-origin images inside cards will not paint — all card images go through `/images/:id` (same-origin).

## 5. Milestones

Work strictly in order; do not start a milestone before the previous one's verification passes. **All commits go through the `git-commit` skill** (conventional commits; it stages logical groups). Push after every milestone. `npm run check` must pass before any commit.

### M0 — Skeleton (DONE, commit `22c9de2`)

Canvas, camera, cell system, spatial index, demo blocks, shape research. Remaining from M0: GitHub repo creation (`gh repo create Today-Wall --public`) and the three stub READMEs (root, `src/`, `product/PRD`).

### M1 — MongoDB + auth + permissions + live sync (Dec 8 evening → Dec 9 midday)

1. Docker MongoDB up; connection module with retry; `MONGODB_URI` env.
2. Collections + indexes (§6.1) in one idempotent `migrate.ts`.
3. Auth: register/login/logout/me; scrypt PINs; sessions collection with TTL index.
4. **`permissions.ts` first, tests before routes** (`node --test`, in-memory collection mocks): public readable by all; home/group grids invisible to non-members. These tests run without MongoDB.
5. Snapshot route + cards CRUD with Zod (cell-bounds, merge-overlap, expiry clamp 1min–7d, payload size limits).
6. Socket.IO: join/leave grid rooms, `card:*` broadcasts filtered per-socket by permissions, presence.
7. Client: login/register shell, composer, cards rendered via **DOM-overlay fallback** with live insert/update/delete.

**Done when:** `scripts/verify-m1.mjs` passes — registers two users via HTTP, opens two sockets, A posts to `grid:public` → B and an anonymous socket receive `card:created`; A posts to A's home grid → B receives nothing and B's snapshot excludes it. Two browser tabs show the same live behavior. Permission unit tests green without DB.

### M2 — Selection, merging, HTML-in-Canvas (Dec 9)

**Status (Dec 9).** The client side was built first, before M1, at the user's request. Done: item 3 (six templates), item 4 (both render paths, chosen by feature detection and switchable in the settings panel) and the transition in item 5 (switching by zooming past a threshold or with the settings buttons). Cards carry `cx, cy, wCells, hCells` in the client and are at most 4×3 cells; on the private wall a card moves by dragging it and grows by one cell each way on a double-click. Not done: the marquee selection and merge of item 1, the server checks of item 2, the two levels of detail in item 5, and item 6, which needs the server. Both layouts are still demo data: the public one is fixed in the client code, the private one is saved in the browser.

Checked so far in headless Chrome 158, on both render paths: the five public cards sit where their cells are at zoom 0.45 to 2.2 and after panning; on the private wall five cards of three shapes (1×1, 2×1 and 1×2 cells) do the same at normal scale, also after one is dragged, grown and added; clicks land on cards where they are drawn and nowhere else; the two paths draw the same cards (149 of 47,040 compared pixels differ, none by more than 5 levels out of 255); a drag pan with 200 cards on the wall runs at 61 frames per second on the canvas path, with no frame longer than 18 ms; the grid lines lie on the cell corners at zoom 0.04, 0.45, 1 and 2.2, and after a pan. Still to check when M1 exists: the two-phone expiry check and `verify-m1`.

1. **Selection tool:** drag a rect over cells → marquee on the world layer → candidate cells highlight; selection must resolve to a rectangle (≤ 4×3 cells for MVP); "merge" creates one card spanning those cells.
2. **Card model v2:** a card stores `cx, cy, wCells, hCells` (merged rect), not just one cell. Server validates merged rects fit the grid and don't overlap existing cards. Unmerge = delete + re-place.
3. **HTML templates:** 6 template functions (news, event, comment, note, photo, widget-frame) in `src/client/src/cards/render/` — each returns HTML string + CSS class; themes as CSS with variant classes (`plate--sunny|rainy|night|...`).
4. **Native path behind feature detect:** canvas gets `content="drawable" layoutsubtree`; each card becomes a `drawable` child; paint loop draws visible cards; camera changes trigger redraw. Fallback path stays selectable for A/B testing and non-Chromium.
5. Camera two-view transition: public ↔ home `flyTo` with fade between card sets; LOD (public view: compact cards/markers; home view: full merged cards).
6. Expiry: TTL index + read-time filter + `card:expired` socket event; client fade-out in final 10s using server clock.

**Done when:** merged 3×2 HTML card renders correctly on both render paths (toggle in HUD); pan stays smooth with 200 seeded cards; comment with 60s expiry disappears simultaneously on two phones; verify-m1 still green. Note paint behavior in `DECISIONS.md` (snapshot scaling quirks observed on this no-GPU device).

### M3 — Private wall: widgets, signals, photos, integrations (Dec 10)

1. Widgets CRUD + rendering: todo, class (manual timetable), mark (countdown), weather — as merged-cell cards bound to signals.
2. **Signal engine:** server computes variant per card from signals (weather feed + hour) on write and on feed change; pushes `card:updated`; themes cross-fade via CSS classes.
3. Photos: client resize ≤1600px, `sharp` re-encode, `data/uploads/`, `/images/:id` permission-checked stream.
4. **Integration registry (§6.7):** built-in keyless functions (weather, time, campus news) + user-supplied API keys kept in localStorage; proxy endpoint with SSRF guards; settings UI (add name/URL/key header, test button).
5. Sanitized custom HTML cards enabled in **private wall and group grids only** (§6.6).

**Done when:** weather feed change flips a card's plate variant live without reload; a user-added integration (e.g. any keyless public API) can be bound to a custom card slot from the UI; widgets persist across restart; permission tests still green.

### M4 — Friend groups (Dec 11 morning)

1. Groups: create (grid placed midway between member homes), invite code + QR, accept flow with role.
2. Group grid rendering: shared cards live for members; locked outline + name for non-members; presence inside grid view; invitee home relocates adjacent.
3. Client: group list, `flyTo` group grid, glow border between online members' homes.

**Done when:** `scripts/verify-m4.mjs` — A creates group and invites B, B accepts, B posts to group grid, A receives it live; anonymous socket and non-member C receive nothing (snapshot shows only locked outline). QR invite scanned by a second phone.

### M5 — Feeds, admin, polish (Dec 11)

1. Bingyan news poller → news cards upsert (dedupe by upstream id in payload), `feed:updated` push; startup `/v1/me` check; graceful banner when key missing.
2. Admin: `ADMIN_USERNAME` env; report button; admin page listing reports with hide/unhide; hidden filtered everywhere.
3. Rate limits: per-user posting/reactions (in-memory token bucket) → 429.
4. Polish: empty/loading/error states, toasts, favicon, meta tags, bilingual copy, calm visual pass per `idea.md` Visual Language.

**Done when:** real Bingyan news appears on the public wall (or graceful banner); report→hide works; spam gets 429; phone review passed.

### M6 — Deploy, docs, rehearsal (Dec 12)

1. `Dockerfile` (multi-stage; compose file with mongo) — deploy to user's server, verify from a second PC on the LAN.
2. `scripts/seed.mjs`: alice/bob (PIN 1234), a group with notes+photos, 5 public comments (one expiring in 2 min), news cards from cache/fixtures.
3. Docs final: root `README.md` (deploy: local + Docker + env vars), `src/README.md` (实现说明: architecture, render paths, permission model, socket protocol, integration registry), `product/README.md` (PRD from `idea.md` + user flow), `product/demo.md` (60-second booth script + hotspot fallback + pre-flight checklist).
4. Load check: 500 seeded cards, pan FPS and snapshot latency (<150ms) recorded in `DECISIONS.md`; fix only the worst offender.
5. Submit before 24:00.

**Done when:** fresh clone + `docker compose up` works with only env vars; two PCs run the full demo scenario; repo pushed; submission link ready.

## 6. Contracts — write these first, then parallelize

### 6.1 MongoDB collections (`src/server/db/migrate.ts`, idempotent)

```ts
users      {_id, username(uniq), displayName, pinHash, homeX, homeY, isAdmin, lastSeen, createdAt}
sessions   {_id: token, userId, expiresAt}                                  // TTL index expiresAt
grids      {_id, kind: 'public'|'home'|'group', ownerId?, originX, originY, w, h, groupId?, createdAt}
gridAccess {gridId, userId, role: 'view'|'edit'|'owner'}                    // uniq (gridId,userId)
groups     {_id, name, ownerId, createdAt}
groupMembers {groupId, userId, role}                                        // uniq (groupId,userId)
cards      {_id, gridId, cx, cy, wCells, hCells, kind, theme, variant,
            payload: {slots…}, authorId, createdAt, updatedAt, expiresAt?, hidden}
           // indexes: (gridId,cx,cy), expiresAt TTL, hidden; uniq (gridId,cx,cy,wCells,hCells) partial where !expiresAt? → no; overlap enforced in code
widgetItems {_id, userId, kind: 'todo'|'class'|'mark', payload, dueAt?, done, createdAt}
reactions  {_id, cardId, userId, emoji, createdAt}                          // uniq (cardId,userId,emoji)
reports    {_id, cardId, reporterId, reason, status:'open'|'resolved', createdAt}
feeds      {_id: source, payload, fetchedAt}
images     {_id, ownerId, mime, bytes, path, createdAt}
integrations (catalog) {_id: name, kind:'builtin'|'user', docs, rateLimit}
```

IDs are UUID strings (`crypto.randomUUID()`). All queries go through typed collection wrappers in `src/server/db/collections.ts` — no ad-hoc collection access in routes.

### 6.2 Coordinates and merging (`src/shared/coords.ts` — extend, don't break)

- Cell = golden-ratio rect, `CELL_W=162`, `CELL_H=100`. Public grid unbounded (±10000). Home grid 8×8 cells assigned by spiral search on register. Group grid 12×8 midway between member homes.
- **Merged card:** rect of cells `cx,cy,wCells,hCells` (MVP cap 4×3). `cellsRect(card)` in shared code returns the world rect; both server overlap checks and client selection math use it.
- Server-side placement validation: merged rect fully inside grid; no overlap with any non-expired, non-hidden card; expires_in clamped 60s–7d.

### 6.3 REST API (`src/server/routes/*.ts`; cookie auth; 401/403 on failure)

```
POST /api/auth/register {username, pin, displayName} → {user}
POST /api/auth/login {username, pin} → {user} + cookie
POST /api/auth/logout
GET  /api/me → {user, home:{x,y}}
GET  /api/snapshot?x0&y0&x1&y1 → {grids:[visible], cards:[visible]}      // permission-filtered
POST /api/cards {gridId?, cx, cy, wCells, hCells, kind, templateId?, payload, html?, expiresInSeconds?}
PATCH /api/cards/:id {payload?, html?, cx?, cy?, wCells?, hCells?, variant?}
DELETE /api/cards/:id            // unmerge+replace is delete + POST
POST /api/cards/:id/reactions {emoji}
POST /api/reports {cardId, reason}
POST /api/groups {name} → {group, grid, inviteCode}
POST /api/groups/:id/invite → {code}
POST /api/invitations/accept {code} → {grid, placement}
CRUD /api/widgets
POST /api/upload (multipart ≤5MB image/*) → {imageUrl:"/images/:id"}
GET  /images/:id                   // permission-checked, private cache
GET  /api/feeds/news | /api/feeds/weather   // from feeds cache only
GET  /api/integrations             // builtin catalog + user's saved (names/URLs only, NO keys)
POST /api/integrations/fetch {name, params}      // builtin: server executes keyless fn
POST /api/integrations/proxy {url, headers?, params?}  // user integrations; SSRF-guarded (§6.7)
POST /api/admin/cards/:id/hide ; GET /api/admin/reports   // isAdmin
GET  /api/health → {ok, serverTime}
```

### 6.4 Socket.IO (`src/server/live/rooms.ts`)

Client→server: `join {gridIds}` (≤20), `leave {gridIds}`. Server→client (permission-filtered per socket): `card:created|updated|deleted|expired`, `presence {gridId, users}`, `feed:updated {source, payload}`. Rooms `grid:<id>`. Unauthenticated sockets may join only `grid:public`.

### 6.5 Permissions (`src/server/permissions.ts`) — single source of truth

`canRead(userId, gridId)` / `canWrite(userId, gridId)` / `visibleGridIdsFor(userId)`. Public grid: read all, write any authed user (rate-limited). Home: owner or explicit `gridAccess` grant. Group: members; `edit` role to write. **Every** route, socket emission and image stream calls these — no permission logic anywhere else.

### 6.6 Custom HTML safety pipeline (private wall + group grids only)

1. Client editor: plain textarea of HTML fragments (no `<script>` yet — it's stripped anyway) + live preview via the same template renderer.
2. Server sanitize with DOMPurify allowlist: `h1–h6,p,span,strong,em,ul,ol,li,img,div,a(mailto:)`, `style` attr with a CSS property allowlist, `class` restricted to `^cw-` prefix. Strip scripts, event handlers, `url()`, external `src` (only `/images/:id` allowed), iframes, forms.
3. Sanitized HTML is stored on the card, compiled into a template wrapper at render time; both render paths render it identically.
4. Length cap 4KB per card. Public-wall custom HTML ships in Phase 2 with moderation tooling.

**Status (Dec 9).** The allowlist exists in the browser only: `src/client/src/cards/sanitize.ts` cleans the HTML when it is saved and again when a card is drawn. **The server check in step 2 is not built.** Until it is, the allowlist runs only in the author's own browser, so it stops an author from breaking their own wall but would not protect anyone else. Custom HTML must not be shown on a wall that another user can see, and the stored HTML must not be trusted, before the server cleans it too on every write.

### 6.7 Integration registry (`src/server/integrations/` + `src/client/src/integrations/`)

- **Builtin keyless** (server-owned): `weather`, `timeofday`, `campusnews`. Each is a typed function `(params) → SignalValue`, registered in a catalog with docs and a per-name rate limit. Cards bind slots to `"integration:weather.temperature"` style signal keys.
- **User-supplied:** stored **only in localStorage** (name, URL, header name, key). Requests go through `POST /api/integrations/proxy` — the client sends its own key per request; the server forwards and **never persists it**.
- SSRF guards on the proxy: HTTPS only; resolve DNS and reject private/loopback/link-local ranges; domain allowlist file (`docs/allowed-api-hosts.md`, extendable by admin); 10s timeout; response capped at 64KB; per-user rate limit.
- Client helper `wall.data.get(name, params)` returns normalized signal values; templates and custom HTML both consume it.

## 7. Cut list (in order, if behind)

Cut freely: custom-HTML editor (keep templates) → integrations proxy UI (keep builtins) → export as PNG → class/mark widgets → admin UI (keep report endpoint + SQL check) → reactions.
Never cut: live two-user sync, expiry, permission tests, selection+merge, html-in-canvas native path with fallback, QR invite + glow, the two-machine deployment check, the three required docs. (Touch support and the phone check moved to Phase 2: the demo is PC only.)

## 8. Phase 2 — after the hackathon (not in MVP budget)

- WebGL/WebGPU shader plates via `texElementImageSubImage2D` / `drawElementImageToTexture` (requires GPU — validate on real hardware).
- User-authored HTML on the public wall with moderation queue and versioning.
- Custom themes shared between users; theme marketplace; fog-of-war world expansion.
- Bingyan per-user timetable (`/v1/schedule/days`) once per-user keys are supported; notifications; location-based grids for campus buildings.
- OffscreenCanvas/worker rendering with `captureElementImage` for heavy walls.

## 9. Working rules for agents

1. **Commits go through the `git-commit` skill** — it analyzes the diff, stages logical groups, writes conventional messages. Push after each milestone.
2. **Verify before claiming done.** Every milestone has a "Done when" — run it, show output. `npm run check` passes before any commit.
3. **Permission changes are security changes.** After touching `permissions.ts`, routes or socket filtering, re-run all `scripts/verify-*.mjs` and the permission unit tests — the two-account leak test is mandatory.
4. **No user text as raw HTML** outside the §6.6 pipeline. Templates render via the sanitizer or fixed slots. No `innerHTML` with unsanitized data, ever.
5. **No-GPU discipline.** Canvas 2D only; if a rendering test fails on this device, re-run with software rendering flags and confirm against the user's browser before debugging code.
6. **Stay in scope.** Product questions go to `DECISIONS.md` with a recommended answer; pick the conservative option. Timebox: if a task exceeds its milestone budget, record it in `BLOCKERS.md` and drop to the cut list.
7. **Phone checks are real checks.** After M2 and M6, verification includes a physical phone (ask the user).
8. Ask the user when you need: the Bingyan API key, a deployment server, Docker/Mongo availability, or a `DECISIONS.md` ruling.
