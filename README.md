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
npm run verify     # check the built app in headless Chrome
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

The build is a folder of static files, so any static host works.

```bash
npm run build
```

Upload `dist/client` to the host. There is nothing to configure on the
server: no environment variables, no database.

On a machine with Node.js, the same preview server can serve it:

```bash
npm install
npm run build
npx vite preview --host --port 4173
```

Put a reverse proxy such as nginx or Caddy in front of it for HTTPS.
Vite's preview server is meant for checking a build; for a site that
stays up, serve the folder from nginx or a static host.

### Where the data lives

For now everything is kept in the browser's local storage: your wall,
its layout, its shaders and the settings. Nothing is sent to a server,
and a wall made in one browser does not appear in another. The backend
that stores walls on a server and syncs them live is the next step; see
`src/README.md`.

## How to use it

- **Move:** drag to pan, scroll to zoom.
- **Switch walls:** keep zooming out of your wall, or into the public
  wall. A ring shows how long to keep going.
- **Select cells:** choose the select tool, then click a cell or drag
  over several.
- **Add a card:** pick one from the palette, or write HTML and put it
  in the selected cells. One selection becomes one card, up to 10 × 5
  cells.
- **Shader on a card:** select a cell of the card, write a shader in the
  effects section, and apply.
- **Shader on the wall:** write one shader in the effects section and
  apply it to the wall.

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
one before. The effects section has a menu of shaders to start from.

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
