# Implementation notes

Today Wall is one TypeScript project. Today it holds the client; the
server is the next milestone.

```
src/client/src/
  main.ts        starts the app
  wall.ts        the wall: cards, the HUD, tools, shaders, layout storage
  gl.ts          the WebGL 2 renderer
  shaders.ts     shader presets, splitting, compiling, the GLSL wrapper
  camera.ts      position and zoom, limits, animated moves
  spaces.ts      the public and the private space, and switching between them
  selection.ts   the selected cells and their rectangle
  hud.ts         the dock: the pill, its popovers, the shortcuts
  invites.ts     the invite popover: make a group, join one by its code
  invite-qr.ts   the invite code as a QR image, drawn client-side
  codebox.ts     the line-numbered code box every editor field uses
  spatial.ts     which cards are near a point or in view
  layouts.ts     the layout types, the public wall, the default private wall
  templates/     the HTML of each kind of card
  sanitize.ts    DOMPurify settings for custom HTML
  cards.css      card looks, widget looks
  hud.css        the dock and its popovers, code boxes, status pill,
                 toasts, first-run overlay
src/shared/coords.ts  cell size and the largest card, shared with the server later
scripts/        checks that run the app in headless Chrome
```

## The canvas

The wall is a `<canvas>` with a WebGL 2 context and `content="drawable"`.
Each card is an HTML element inside it with the `drawable` attribute. The
browser takes a picture of each card and hands it to a `paint` event; the
app draws those pictures with WebGL, then calls `markDrawnCards()` and
`requestPaint()` when something changed. The loop does no work between
frames unless a shader animates.

Three layers are drawn in order:

1. **Grid.** A 2D layer under the cards. The lines belong to the wall, so
   they follow the cells when the camera moves and fade out when zoomed
   out. A dot on every crossing makes the grid read as places; the dots
   stop while they would be too many to be cheap.
2. **Cards.** Each card's picture, with the card's own shaders applied
   one after another.
3. **Wall shader.** One more pass over the finished picture, for the
   shader set on the space, then every shader effect, newest last.

Chrome only: drawing HTML into a canvas this way is an API that exists
only there. No other browser is supported.

## Rendering

- **One quad.** Every pass draws the same unit square, placed by a
  `uRect` uniform. Nothing is rebuilt per frame. Each program owns a
  vertex array made once, so a pass only switches arrays.
- **Cached uniforms.** Each program looks up its uniform and attribute
  locations once.
- **Pictures are reused.** A card's picture is taken again only when the
  browser says it changed. The 2D layers are redrawn and re-uploaded
  only when something other than shader animation changed; a card
  picture that just arrives alone costs no 2D-layer work.
- **Colours are premultiplied** in every render target, so card pictures
  can be blended without dark fringes. A shader receives straight colours
  from `pick()`.
- **Texture rows.** A picture the browser took of a card and a copy of a
  2D canvas start with the top row; a picture WebGL rendered starts with
  the bottom row. The `flip` argument of `WallGL.pass` and the `uFlip`
  uniform account for it. Storage of the 2D-layer textures is allocated
  once and updated in place; the premultiply of the copies happens in
  the pass shader (`uStraight`), not on the CPU.
- **The loop sleeps.** Every shader is checked over its text before
  compiling: one whose body never reads `time` cannot change after its
  first frame, and the frame loop stops asking for paints while only
  such shaders are on. Measured in headless Chrome, a still wall shader
  goes from 60 paints/s to none (see `npm run measure`).

### Sharpness when zoomed in

A card's picture would get soft as the camera zooms in, so the picture is
taken at a larger size and drawn back down. The step is 1, 2 or 3 times
the card's size in cells: the smallest step that is not below the zoom.
The card element is made that large and its content is scaled up with
CSS `zoom`, so text is typeset at the larger size rather than enlarged.
Above zoom 3 the picture is enlarged again and softens.

## Shaders

The user writes one function and no setup code:

```glsl
vec4 effect(vec2 uv, vec4 color, float time)
```

- `uv` runs from (0, 0) to (1, 1) across the picture, top-left first.
- `color` is the colour at that point.
- `time` is in seconds since the app started.
- `pick(vec2)` reads the picture at another point, clamped to its edge.

A card can have several shaders. They are separated in the text box by a
line holding only `---`, and each one takes the output of the one before.
The wall shader uses the last part only. A shader that does not compile
is refused, and the compiler's message is shown.

Shaders on a card are stored with the card, under `shaders`. The wall
shader is stored for each space under `todaywall.shader.<space>`.

### A card in a view tab

`view` in the cell menu opens one card fullscreen in a new tab with the
card itself (and its shaders) in the URL, so a reload finds it and the
address can be shared. A card without shaders is plain DOM there. A card
with shaders keeps the wall's pipeline: it stays a drawable child of the
canvas, `WallGL` takes its picture and the card's shader passes draw it
onto a centred quad of the tab — the same `render()` the wall uses, with
the quad taking the place of the card's usual rectangle.

## Effects

`src/client/src/effects.ts` is the injection surface for custom visuals.
Three kinds, any number at once:

```js
const w = window.__todaywall;          // dev builds only

// a GLSL fragment over the finished wall
w.setShaderEffect('mine', `
  vec4 effect(vec2 uv, vec4 color, float time) {
    vec4 c = pick(uv);
    c.rgb *= 0.8;
    return c;
  }`);

// a 2D draw into the under (back) or over (front) layer
w.setCanvasEffect('ring', 'over', (ctx, f) => {
  ctx.strokeStyle = '#58a6ff';
  ctx.strokeRect(4, 4, f.vw - 8, f.vh - 8);
});

// an HTML element over everything the canvas draws
w.setHtmlEffect('tag', el);

w.removeEffect('mine');   // take one down
w.effectIds();            // what is on
```

An effect set again with the same id replaces the one before. A canvas
effect with `animate: true`, and a shader whose body reads `time`, keep
the frame loop awake; anything still costs nothing between frames.

## Cells and cards

- A cell is 161.8 × 100 world units, a golden-ratio rectangle.
- A card takes a rectangle of cells, up to 10 × 5.
- With the select tool, a click selects one cell and a drag selects a
  rectangle. The width and height fields resize the selection from its
  top-left cell.
- Custom HTML put into a selection becomes one card of that size.

## Spaces

The public wall and the private wall are two spaces on the same canvas.
Each has its own range of zoom. Zooming past the end of a range switches
to the other space.

The switch asks for confirmation first. Two styles exist and both stay
in the code:

- **`hold`** (the default): the zoom must stay past the end for 150 ms.
  A ring shows how far along the hold is.
- **`bounce`**: the zoom springs back, and a second push within a short
  time switches.

## Storage

Everything is in the browser's local storage for now:

| Key | Contents |
| --- | --- |
| `todaywall.layout.private` | the cards of the private wall |
| `todaywall.shader.<space>` | the shader of a space |
| `todaywall.welcomed` | the first-run overlay was dismissed |
| `todaywall.spaces` | the space shown and its settings |

Custom HTML is cleaned with DOMPurify in the browser before it is added.

## Checks

```bash
npm run check     # type check
npm run build     # type check and the build in dist/client
npm run preview   # serve the build on http://localhost:4173
npm run verify    # both page checks against the build (needs the preview server)
```

The checks in `scripts/` open the page in headless Chrome and use it as a
user would, through clicks, keys and what the page shows. A build leaves
out the test hook that the dev server has, so they read nothing from the
app's state.

- `verify-build.mjs`: the dock, the public wall, the first-run overlay,
  a click on a card, the palette, shader presets and a reload.
- `verify-select.mjs`: the select tool, a typed size and its limit, HTML
  put into a selection, and the card after a reload.

Both take `PREVIEW_URL` to say which page to open.

## Not built yet

- **Accounts on the client.** The server has them (register/login with a
  PIN); the wall does not ask for them yet and posts anonymously, so the
  private wall is still only a separate space in one browser.
- **Per-user Bingyan keys for the timetable** (`/v1/schedule/days`);
  the current key is the server's own.

## The server

One TypeScript process (`src/server`): Fastify serves the REST surface
and the built client, Socket.IO pushes live changes, SQLite keeps them.
Everything runs behind one port (`PORT`, 3000 default).

```
src/server/src/
  index.ts        boot: db, migrate, static, socket.io, feeds
  db.ts           SQLite through node:sqlite; every table and query
  migrate.ts      idempotent: creates the public grid
  accounts.ts     one register path: user + home grid on a spiral spot
  pin.ts          scrypt PIN hashing
  permissions.ts  the single source of permission truth (6.5)
  service.ts      all writes: cards, groups, widgets, reports, images
  routes.ts       the REST adapters (validation with Zod)
  live.ts         Socket.IO rooms, permission-filtered events
  feeds.ts        pollers: Bingyan news, Open-Meteo weather
  sanitize.ts     server-side DOMPurify for custom HTML (6.6)
```

### Storage (SQLite, DECISIONS D1)

MongoDB was planned first and replaced: the data model is joins all the
way down, expiry needs a push event a TTL index cannot give, and one
database file an agent can inspect beats a daemon for this scale. Tables
in `db.ts`: `users, sessions, grids, grid_access, groups, group_members,
cards, widget_items, reports, feeds, images, kv`. Cards carry their slot
values as a JSON payload; `expires_at` is filtered at read time and
swept every tick, because the client needs `card:expired` to animate the
card away.

### Permissions

`visibleGridIdsFor(viewer)` returns every grid the viewer may read, with
the role: public readable by all (writing needs an account), home owned
by its user (sharable through `grid_access`), group for its members.
Every route, socket emission and image request goes through it — the
two-account leak test in `scripts/verify-m1.mjs` proves a private card
reaches neither another user's socket nor their snapshot.

### Live protocol

Sockets join `grid:<id>` rooms with `join {gridIds}`; the server filters
every join and every emission by permission, so a private card never
travels to a socket that may not read it. Events: `card:created`,
`card:updated`, `card:deleted`, `card:expired`, `feed:updated`,
`grid:created`. Anonymous sockets may join only the public room.

### Feeds

The server is the only caller of third-party APIs. Bingyan hot posts
poll every 60 s (scope `hot:public:read`, 30/min upstream limit,
`Retry-After` honoured on 429/503, last good payload kept and served);
weather comes from Open-Meteo every 15 min without a key. A missing
`BINGYAN_API_KEY` degrades to the demo layout with a placeholder card.

### Checks

```bash
node --test src/server/src/__tests__/permissions.test.ts   # permissions, no daemon
node scripts/verify-m1.mjs       # two-user live sync + privacy (server running)
```

## Known limits

- Text softens above zoom 3.
- The cost of the shaders on a real GPU is untested; this machine runs
  WebGL in software.
- The spatial index stores a card that covers several cells under its
  top-left cell only.
- With the `bounce` style, a scroll with several notches can switch on
  the first one.
- The camera starts a pan on pointer-down before the wall decides
  whether the press was meant for something else.
