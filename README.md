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
npm run dev
```

Open the address Vite prints, `http://localhost:5173` by default.

## Build and check

```bash
npm run build      # type check, then the production build in dist/client
npm run preview    # serve the build on http://localhost:4173
npm run verify     # every check; each suite gets its own fresh server
npm run measure    # paints per second of the built app in headless Chrome
```

`npm run measure` needs the preview server running as well. It applies
a still shader and an animated one through the panel and reports the
paints a second in each state; a wall that sleeps asks for no paints
while only still shaders are on. The numbers come from headless Chrome
with its software raster, so treat them as relative, not absolute.

`npm run verify` needs the preview server running, and
`google-chrome-stable` on the machine. It opens the built page and walks
through it as a user would: the first-run overlay, a click on a card,
the palette, shader presets, the select tool and a reload. Each run uses
its own browser profile.

To run the select-tool check against the dev server instead:

```bash
npm run dev &
node scripts/verify-select.mjs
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

`.env` (see `.env.example`) holds the optional values:

| Variable | Meaning |
| --- | --- |
| `BINGYAN_API_KEY` | campus news from the Bingyan Open Platform; the wall runs fine without it |
| `ADMIN_USERNAME` | the account that may hide reported cards |
| `PORT` | host port for the app (default 3000) |

The demo speaks plain HTTP on `http://IP:PORT`; put a reverse proxy such
as nginx or Caddy in front for HTTPS if a domain exists. Everything the
server keeps — the database file and uploaded photos — is in the
`todaywall-data` volume, so `docker compose down` does not lose it. Data
leaves with `docker compose down -v`.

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

Everything lives in one floating dock at the bottom centre of the window.
Its popovers open above it; `Esc` or a click outside closes them.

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
- **Add a card:** open `add` (or press `A`) on your wall, pick one from
  the palette, or type HTML and press `put in the selected cell`.
  Middle-drag picks the cells first; one selection becomes one card, up
  to 10 × 5 cells.
- **View a card:** `view` in a cell's menu opens it fullscreen in a new
  tab; the card goes in the address, so the tab can be reloaded and
  shared. A card with shaders keeps them there.
- **Shader on a card:** select a cell of the card, open `code` (or press
  `E`), write in the *card shader* tab and apply.
- **Shader on the wall:** open `code`, write in the *whole wall* tab and
  apply; `remove` takes it off again.
- **Help:** the `help` item (or `H`) shows the welcome overlay again.

Code is written in the code boxes: line-numbered editors where `Tab`
indents with two spaces and `Ctrl/Cmd+Enter` applies what you wrote. The
line under each box reports errors in red.

A shader is one GLSL function:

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
one before. Both code boxes have a menu of shaders to start from.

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
