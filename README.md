# Today Wall

A spatial wall for campus life. One full-screen canvas holds two walls: a
**public wall** with campus news and events, and **your own wall** with
your day on it. Zoom out of one and you arrive in the other.

- **Public wall:** news, events and comments that expire on their own.
- **My wall:** weather, a clock, the next class, a countdown, goals and
  notes. Add cards, resize them and write your own HTML.
- **Shaders:** put a GLSL shader on any card, or over the whole wall.

Built for the Bingyan hackathon (campus product and multiplayer tracks).

## Requirements

- **Node.js 20 or later.**
- **Chrome 157 or later.** Cards are drawn by the browser into the
  canvas, an API only Chrome has. Other browsers show an empty wall.
- No GPU is needed, but a GPU makes shaders cheaper.

## Run it

```bash
npm install
npm run serve
```

`serve` builds the client, stops any server of this checkout already on
the port (others — test worlds, the verify suites — are left alone),
starts the server, waits for its health answer and streams its log;
Ctrl-C stops it. Run it again after changing anything and it just works:

```bash
npm run serve            # build + restart
npm run restart          # restart without a rebuild (server code only)
npm run serve -- --seed  # seed demo data into DATA_DIR first
```

`npm run dev` still starts the bare Vite dev server (client only, no
backend) for work on styles and layout without the wall behind it.

Open the address the script prints, `http://localhost:3000` by default
(`PORT` in `.env` moves it).

## Build and check

```bash
npm run build      # type check, then the production build in dist/client
npm run preview    # serve the build on http://localhost:4173
npm run verify     # every check; each suite gets its own fresh server
npm run measure    # paints per second of the built app in headless Chrome
```

`npm run measure` needs the preview server running as well
(`npm run preview`). It applies a still shader and an animated one
through the edit window and reports the paints a second in each state;
a wall that sleeps asks for no paints while only still shaders are on.
The numbers come from headless Chrome with its software raster, so
treat them as relative, not absolute.

`npm run verify` needs the preview server running, and
`google-chrome-stable` on the machine. It opens the built page and walks
through it as a user would: the first-run overlay, a click on a card,
a card added in the edit window, shaders, the selection and a reload.
Each run uses its own browser profile.

To run the selection check and the edit window check against a server
of this checkout instead:

```bash
npm run serve &
node scripts/verify-select.mjs
node scripts/verify-edit-window.mjs
```

## Deploy

### On a server, with the backend (the demo setup)

The whole app is one Node process plus one data volume; SQLite lives in
that volume, so nothing else runs.

```bash
npm install
npm run build                       # client in dist/client
docker compose up -d --build        # one container, volume for the data
docker compose exec app node scripts/seed.mjs    # optional demo data
curl http://IP:3000/api/health      # -> {"ok":true, ...}
```

`.env` in the checkout holds the optional values (Docker Compose reads
it when it starts the container, and the server reads it at boot):

| Variable | Meaning |
| --- | --- |
| `BINGYAN_API_KEY` | campus news and timetables from the Bingyan Open Platform (scopes: `hot:public:read`, `schedule:self:read`); the wall runs fine without it |
| `BINGYAN_API_KEY_PUBLIC_READ` | a spare key the poller falls back to |
| `ADMIN_USERNAME` | the account that may edit the public wall and hide reported cards |
| `USER_USERNAME` | the second demo account, for the two-machine demo |
| `PORT` | host port for the app (default 3000) |

The demo speaks plain HTTP on `http://IP:PORT`; put a reverse proxy such
as nginx or Caddy in front for HTTPS if a domain exists. Everything the
server keeps — the database file and uploaded photos — is in the
`todaywall-data` volume, so `docker compose down` does not lose it. Data
leaves with `docker compose down -v`.

The same checkout without Docker: `npm run serve` after `npm install`
(builds the client and starts the server; `--seed` seeds demo data).

### Client only (no backend)

The build is a folder of static files, so any static host also works; the
wall then keeps everything in the browser's local storage.

```bash
npm run build
```

Upload `dist/client` to the host. Nothing to configure there: no
environment variables, no database.

### Where the data lives

With the backend running, the public wall and its cards live on the
server (SQLite) and reach every viewer live over a socket. Your private
wall still lives in the browser's local storage, and a wall made in one
browser does not appear in another until accounts can own private walls
(the next step; see `src/README.md`).

## How to use it

The dock at the bottom centre of the window holds the wall switch, the
account, group and settings items, and help. Its popovers open above it;
`Esc` or a click outside closes them. Cards are changed in the edit
window, which the right-click menu opens. Shaders and templates are
written there too, or in the code panel, which `code` in the `settings`
popover opens.

- **Move:** drag to pan, scroll to zoom.
- **Switch walls:** the `public` / `my wall` segment in the dock, or keep
  zooming through the edge of either wall. A ring shows how long to keep
  going. Every switch lands you centred at the wall's origin.
- **Accounts:** the `sign in` item registers you (name + PIN) and gives
  you your own wall on the server — one PIN per account, kept as a
  scrypt hash.
- **Friend groups:** a signed-in user opens the `groups` item, names a
  group and gets an invite code with a QR image; friends scan it (or
  type the eight-character code) and land on the group's shared wall,
  which the server places midway between the members' homes.
- **Select:** press the middle (scroll) button on a card to select the
  whole card, or on an empty cell to select that cell. Drag with it to
  select more cells, of any size. A left click selects nothing.
- **Add a card:** right-click an empty cell (or the cells you selected)
  and choose `edit`. The window that opens shows the built-in cards
  first, each as the card it adds; click one to add it. Under them are
  the templates: click one to put its code in the HTML box,
  where you can change it. Under them is a
  row of the shaders that come with the app for a card: click one to put
  its code in the shaders box. At the bottom is a code area for a card
  of your own: write HTML in the box, and shaders in the wide box under
  it if you want to
  change how the card is drawn, then
  press `add this card`. The new card fills the cell you right-clicked,
  or the whole selection when the click is inside one. To make it larger,
  type a width and a height in the `size in cells` row under the tabs:
  the card fills that many cells from the cell you right-clicked, which
  stays its top-left corner. Custom HTML gets no styling from the app:
  what you write is what shows.
- **Edit a card:** right-click a card and choose `edit`. The same window
  opens for that card, with its HTML and shaders already in
  their boxes, and the built-in card it is marked `current`. Change the code
  and press `save`: with HTML in the box the card shows it in place of
  its built-in look, and with the box empty a built-in card keeps its
  look and only takes the shaders. Clicking another built-in card turns
  the card into it, where it is and at its size. The card stays on its
  cells either way. Picking a shader from the list and pressing `save`
  puts it on the card; the one the card already has is marked. What a
  built-in card says (a note's text, for example) cannot be changed from
  the window yet.
- **Resize or move a card:** drag one of a card's edges — the top edge
  grows it upward, the right edge widens it, a corner does both — and it
  is redrawn as it snaps to whole cells. Drag the middle of a card to
  move it.
- **Right-click menu:** on your wall in edit mode, a right click on a
  cell or a card opens its menu: `edit`, and on a card also `view` and
  `delete`.
- **View a card:** `view` in the right-click menu opens it fullscreen in
  a new tab; the card goes in the address, so the tab can be reloaded
  and shared. A card with shaders keeps them there. Canvas code is not
  carried into it: there such a card shows its HTML alone. Nothing else
  opens it: clicking a card does not.
- **Edit and view mode:** the `settings` item on the dock switches the
  wall between `edit` and `view`, and remembers it for the next visit.
  In view mode the wall is a poster: you can pan and zoom it, and its
  menu has `view` alone. Nothing can be added, changed or deleted until
  you switch back.
- **Write code:** `code` in the `settings` popover opens the code panel,
  on three pages. `card shader` lists the cards of your wall as chips:
  click a card, then click one of the shaders that come with the app or
  write your own in the box, and `save on the card` puts it on that
  card; an empty box takes the card's shader off. `whole wall` does the
  same for the shader of the whole wall. `templates` is where templates
  are made: click one to open it, or `+ new` to start from
  nothing; give it a name, and write the code. The card it makes is
  previewed under
  the box. `save template` keeps it in this browser and lists it in the
  edit window as well; `add to my wall` makes a card from it at once,
  in the cells you selected if they are empty; `delete` takes one of
  your own away. The templates that come with the app cannot be changed
  or removed: saving one keeps a copy of it as yours. `code` is switched
  off in view mode.
- **Shader on a card:** right-click the card, choose `edit`, and write
  in the shaders box; `save` puts it on the card. The `card` page of the
  window has a row of shaders to start from. The `card shader` page of
  the code panel does the same for any card of your wall.
- **Shader on the wall:** right-click a cell of your wall, choose `edit`
  and switch to the `whole wall` tab. Click one of the shaders there or
  write your own in the box, then press `save on the wall`; the window
  closes and the wall has the shader. `remove` takes it off again.
- **Help:** the `help` item (or `H`) shows the welcome overlay again.

Code is written in the code boxes: line-numbered editors where `Tab`
indents with two spaces and `Ctrl/Cmd+Enter` applies what you wrote. The
line under each box reports errors in red.

Only a shader is described here. It is one GLSL function:

```glsl
vec4 effect(vec2 uv, vec4 color, float time) {
  float wave = sin(uv.y * 14.0 + time * 2.0) * 0.03;
  return pick(vec2(uv.x + wave, uv.y));
}
```

`uv` runs from (0, 0) at the top-left to (1, 1) at the bottom-right,
`color` is the colour at that point and `time` is in seconds. `pick(uv)`
reads any other point of the picture. Several shaders in a row are
separated by a line holding only `---`; each one takes the output of the
one before. Each page of the edit window has a row of shaders that come with the
app, to start from: click one to put its code in the box.

## Repository layout

```
src/client/    the app (TypeScript, Vite)
src/README.md  implementation notes
product/       the product: what it is for and what it should do
docs/          research and the card catalog
scripts/       checks and measurements that run the app in headless Chrome
```

## License

Not yet chosen.
