# Implementation notes

Today Wall is one TypeScript project: a client (Vite) and a server
(Fastify + Socket.IO + SQLite) sharing the card contract in
`src/shared/`.

```
src/client/src/
  main.ts        starts the app: the wall, or a plain page for an old
                 ?view= address
  wall-entry.ts  dev/e2e hooks, then `Wall`
  wall.ts        the wall: the canvas, all the tools, layout storage; it
                 wires every folder below together
  server.ts      the link to the server: REST for snapshots and writes,
                 Socket.IO for live updates

  grid/          the grid the wall is: pure engine over cells
    camera.ts      position and zoom, limits, animated moves, world <-> screen
    spatial.ts     which cards are near a point or in view
    selection.ts   the selected cells and their rectangle
    layouts.ts     the layout types, the public wall, the default private wall
    spaces.ts      the public and the private space, and switching between them
    shaders.ts     shader presets, splitting, compiling, the GLSL wrapper
    gl.ts          the WebGL 2 renderer
    effects.ts     the effect layer: rain, snow and the like, over the wall

  cards/         the card domain: what a card is, shows and may carry
    sanitize.ts    DOMPurify settings for custom HTML, style scoping
    templates.ts   templates for cards: the ones that come with the app, and
                   the user's own, kept in the browser
    cards.css      card looks, widget looks
    render/        the HTML of each kind of card, and cardMarkup, which
                   renders the markup a card element is poured into

  ui/            everything a user looks at and works in beyond the canvas
    hud.ts         the dock: the pill, its popovers, the shortcuts
    hud.css        the dock and its popovers, code boxes, status pill,
                   toasts, first-run overlay, the edit window
    dialog.ts      showing a dialog as a window that also closes from
                   outside it
    codebox.ts     the line-numbered code box every editor field uses
    chips.ts       the rows of chips: shaders that come with the app, and templates
    editwindow.ts  the edit window: the templates, the shaders that come with the
                   app, and a code area (HTML, shaders) for a card of the
                   user's own; it adds a card, or edits one, and its second
                   page is the shader of the whole wall
    codepanel.ts   the code panel, which `code` in the settings popover opens: a
                   shader for one card, the shader of the whole wall, and the
                   templates
    invites.ts     the invite popover: make a group, join one by its code
    invite-qr.ts   the invite code as a QR image, drawn client-side

src/shared/coords.ts  cell size, and the numbers the server's card limit
                 is taken from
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

Shaders on a card are stored with the card, under `shaders` —
server-side too since the cards carry their code to the database (see
Storage, below). The wall shader is stored for each space under
`todaywall.shader.<space>`, or in the account's prefs once signed in.

### A card in a view tab

`view` in the cell menu (opened by a right click) opens one card
fullscreen in a new tab with the card itself (and its shaders) in the
URL, so a reload finds it and the
address can be shared. A card without shaders is plain DOM there. A card
with shaders keeps the wall's pipeline: it stays a drawable child of the
canvas, `WallGL` takes its picture and the card's shader passes draw it
onto a centred quad of the tab — the same `render()` the wall uses, with
the quad taking the place of the card's usual rectangle.

## Effects

`src/client/src/grid/effects.ts` is the injection surface for custom visuals.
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
- A card takes a rectangle of cells, of any size.
- The middle button selects, on your wall in edit mode. A press takes
  the card under the pointer whole, or the one cell there if it is
  empty; a drag grows that selection to the cell under the pointer
  (`rectHull` in selection.ts). A size typed in the edit window makes a
  new card that many cells from the top-left cell of the rectangle the
  menu was opened on. A selection has no size limit.
- A left click selects nothing and opens no menu: it clears a selection
  made with the middle button. The cell menu is a right click's. On
  your wall in edit mode it has edit, view and delete, and works on the
  selection the click is inside of, or on what was clicked. In view mode
  it has view alone, over a card; nothing else can be done there, and a
  click on a card opens no reading tab.
- The menu's `edit` opens the edit window (editwindow.ts), for one of
  two things. On empty cells, the window adds a card: a built-in one
  fills the rectangle the menu was opened on, of that size, or the code
  area makes a card of the user's own. On a card, the window edits that
  card where it is and at its size, and the boxes start with the card's
  HTML and shaders. The built-in the card already is is marked
  (`builtinOf` in grid/layouts.ts — the card kinds a pick adds; a card
  is none of them), and picking it changes
  nothing, so the card keeps its text. Picking another built-in turns
  the card into it and drops its HTML (`cardAsBuiltin`);
  saving the code gives the card the HTML and shaders as
  written (`setCardCode`), with the box of what the card shows empty
  leaving a built-in card its look.
- The window is a modal dialog, in the page only while it is open. The
  built-in cards come first, one preview for each entry of
  `CARD_PALETTE`, each laid out as the one-cell card a pick adds and
  zoomed to the width of its place. Under them are the templates
  (`allTemplates` in cards/templates.ts): a click puts a template's code
  in the HTML box, so the card becomes the template. Under them are the
  shaders that come
  with the app for a card (`SHADER_PRESETS` in grid/shaders.ts, one chip for
  each): a click puts its code in the shaders box, and the shader whose
  code is in the box is marked. Under them is a code area with two
  code boxes: HTML, and shaders under it, the
  full width. The HTML has to leave something after
  it is sanitised, and every shader has to
  compile, before a card is
  made or changed; otherwise the message goes under the box it is about
  and the window stays open. Shaders without HTML are
  refused for a new card: a shader only changes how a card is drawn. A
  card that has HTML cannot be saved without any, for the
  same reason.
- The window has two pages, chosen from tabs under the title, and opens
  on the first. The page for the card is what is described above, with a
  row for the size of a new card (`edit-cols`, `edit-rows`) while one is
  added: typing there changes the rectangle the card fills, from its
  top-left cell (`resizeRect` in selection.ts). A card being edited
  keeps its cells, so the row is hidden for it. The page for the whole
  wall lists the shaders that come with the app for the wall and has a
  box for one of the user's own (`edit-wall-shader`), which shows the
  shader the wall has. `save on the wall` hands the code to
  `setWallShader`: the window closes once the wall has it, and a shader
  that does not compile leaves the window open, with the message under
  the box. `remove` takes the shader off, and is off while the wall has
  none. The dock has no add or code item any more; both were popovers
  there, with the `A` and `E` shortcuts.
- `code` in the settings popover opens the code panel (codepanel.ts), a
  second dialog that wears the edit window's class for its shape. Its
  pages are a shader for one card of my wall (the wall's cards as chips;
  `setCardShader` in wall.ts), the shader of the whole wall
  (`setWallShader`, told to write the shader of the private wall even
  while another wall is shown), and the templates. A template is
  `{ id, name, code, builtin? }`. The user's
  are kept in localStorage `todaywall.templates`; the ones that come
  with the app cannot be changed or removed, and saving one keeps a
  copy. The page has an editor with a preview of the card the template
  makes, `save template`, `add to my wall` (`addFromTemplate`: the
  selection when its cells are empty, else the first free place for a
  2 × 1 card from `freeSpot` in grid/layouts.ts, else for a 1 × 1 one), and
  `delete`. The entry is off in view mode.
- Custom HTML put into a selection becomes one card of that size.
- On your wall in edit mode, a drag that starts in the middle of a card
  moves it. One that starts within a few screen pixels of an edge moves
  that edge only (the opposite edge stays), from a corner it moves both,
  and the card is laid out and drawn again at every size on the way.
  `stretchCard` in grid/layouts.ts does the cell arithmetic: whole cells, at
  least 1 × 1, and never onto another card.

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

With no account, everything is in the browser's local storage:

| Key | Contents |
| --- | --- |
| `todaywall.layout.private` | the cards of the private wall |
| `todaywall.shader.<space>` | the shader of a space |
| `todaywall.welcomed` | the first-run overlay was dismissed |
| `todaywall.spaces` | the space shown and its settings |

Signed in, the same four move to the server's `prefs` table under the
account's id — written through on every save, restored at sign-in, so
the wall follows the user from browser to browser.

Custom HTML is cleaned with DOMPurify in the browser before it is
added, and filtered again by the server's sanitizer before it is
stored — the shipped allowlist, cut to the same shape on both ends
(see sanitize.ts in client and server).

## Who may edit what

The wall shown decides who its editor is:

- **My wall** (the private space) — its owner, once signed in. A signed-out
  visitor has a private wall of their own in the browser, not on the
  server.
- **The public wall** — the platform admin alone (`ADMIN_USERNAME`).
  Everyone else reads it in view mode: the mode toggle greys out and a
  right click on a card shows the browser's own menu, not the wall's.

`mayEditHere` in wall.ts is the single client-side switch; the server
enforces the same rule per request (`canWrite` in permissions.ts), so a
doctored client still writes nothing. Drags and resizes of remote cards
patch their `cx, cy, wCells, hCells` on the server when the drag ends.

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

- `verify-build.mjs`: the dock (with no add or code item), the public
  wall, the first-run overlay, a click on a card, a card added and
  shaders chosen in the edit window, and a reload.
- `verify-select.mjs`: the selection (the middle button, a left click
  that selects nothing, no size limit), a size typed in the edit window,
  HTML added through it, the card after a reload, and a wide card drawn with its
  top-left corner far off the screen.
- `verify-edit-window.mjs`: the cell menu and the edit window: the menu
  without the size steps, a card picked in the window, the code area
  (HTML, HTML with shaders, a shader that does not compile, shaders
  without HTML), editing a card (its code in the boxes, the built-in it
  is marked, a built-in picked for it, code saved on it), the shaders
  that come with the app (listed, clicked, saved, each of them saving on
  a card), the size of a new card typed in the window, the page for the
  whole wall, and the window on a small screen.
- `verify-mode.mjs`: edit and view mode: what a click on a card opens
  in each, what the cell menu offers in each, and the mode after a
  reload.

Each takes `PREVIEW_URL` to say which page to open. The code panel has
no check here yet: it was looked at
once in headless Chrome, with a one-off script.

## Not built yet

- **Per-user Bingyan keys for the timetable** (`/v1/schedule/days`);
  the schedule is the server key's own account's day for every viewer.
- **The text of a built-in card in the edit window.** The window edits
  a card's HTML and shaders, and can turn the card into another
  built-in one; it does not show what a built-in card is made of (a
  note's title and body, for instance). Those can only be changed by
  replacing the card.
- **Comment cards in the UI.** The kind, its expiry and the server's
  expiry pipeline are built; the dock has no composer for one yet.
- **Editing another user's public card.** `ownCard` answers to the
  author alone, so the admin, who may hide a reported card, cannot edit
  or delete one that is not theirs.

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
cards, widget_items, reports, feeds, images, kv, prefs`. Cards carry
their slot values as a JSON payload plus the custom `html`, `css` and
`shaders` columns; `expires_at` is filtered at read time and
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
poll every 60 s (scope `hot:public:read`, `Retry-After` honoured on
429/503, last good payload kept and served); the timetable is fetched
per viewer on demand and cached for the day in the feeds table (private:
emitted to its owner alone); weather comes from Open-Meteo every 15 min
without a key. A missing `BINGYAN_API_KEY` means no campus news: the
public wall has no cards of the app's own, so it then shows only what
the admin placed on it (with a key, the feed puts a row of news cards
on a wall that has none). The loader in `index.ts` reads the repo's
`.env` at boot, so `npm start` alone brings the key along (values the
environment already carries win).

### Accounts and prefs

Register and login are `POST /api/auth/register|login` (name + PIN,
scrypt-hashed; sets an `HttpOnly` session cookie and returns a bearer
token the client keeps per account for a signature-free re-sign-in).
Sign-in is what turns the private wall server-backed: the layout, the
templates, the wall shader and the space settings flush to the `prefs`
table on change and on sign-out (hooks wired in wall.ts), and the
leaving account's shelf is written back before another account
restores its own.

Two rules keep the walls apart on one browser (`syncAccount` and
`applyProfile` in wall.ts; DECISIONS.md D3). A page that opens signed
in treats what the browser holds as that account's own cache, so the
guest set that sign-out restores is the standard set. A sign-in starts
from the standard set with the account's shelf on top, so an account
with nothing saved never starts from the wall on screen, which was
another account's.

### Checks

```bash
node --test src/server/src/__tests__/permissions.test.ts   # permissions, no daemon
node scripts/verify-m1.mjs       # two-user live sync + privacy
node scripts/verify-m4.mjs       # group invites, roles, live updates
node scripts/verify-m5.mjs       # reports, admin hide/unhide, rate limits
node scripts/verify-html-card.mjs  # sanitised HTML + CSS, restored on reload
node scripts/verify-shaders.mjs    # card shaders compile, run, persist
```

`npm run verify` runs them all, each against its own fresh server and
world; see the root README.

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
