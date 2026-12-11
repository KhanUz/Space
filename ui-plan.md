# UI Plan — Polished user UI, dev HUD removed, camera homes at (0, 0)

Decisions made with the user:

- **Camera homing:** home on *every* entry (dock buttons *and* the zoom-out-confirm
  switch always land centred at (0, 0)).
- **UI shape:** a bottom-centre dock with anchored popovers.

## 1. Remove the dev HUD

- Delete the `#hud-panel` markup, the switch-threshold sliders (`hud-out`,
  `hud-in`, `hud-repeat`, `hud-commit`), the confirm-style buttons
  (`hud-bounce` / `hud-hold`), `hud-exit`, and the `bind()` / `showConfirm()`
  machinery in `wall.ts`, plus the dev zoom text in `updateHudLive()`.
- `Spaces` keeps its internal defaults (hold style, 0.3 / 2.5) — no
  user-facing tuning UI anymore. Dead CSS in `hud.css` goes with it.

## 2. New user UI: bottom-centre dock (new `src/client/src/dock.ts`)

A floating glass pill (blur, subtle border, gentle hover) at the bottom
centre of the wall, with 4 items:

| item | what it shows |
|---|---|
| `public / my wall` | space segment, active side lit (ids `hud-public`, `hud-private` kept) |
| **add** | anchored popover: selection size (`hud-cols`, `hud-rows`), palette grid (`.hud-palette__item` kept), the HTML **CodeBox** (`hud-html`), put button (`hud-put`) |
| **code** | anchored popover with two tabs — *card shader* / *wall shader*: CodeBox + presets menu (`hud-card-presets`, `hud-wall-presets`), apply/remove buttons (`hud-card-put`, `hud-wall-put`, `hud-wall-clear`), error note (`hud-card-note`, `hud-wall-note`) |
| **help** | reopens the welcome overlay |

- Popovers spring from the dock, close on outside click, `Esc`, or re-press.
- Shortcuts: `A` → add, `E` → code, `H` → help (only when no card input has
  focus); `Esc` steps down popover → cell menu → selection.
- add/code work only on **my wall**; from the public wall they show a
  "switch to your wall first" hint (same semantics as today's disabled state).

## 3. CodeBox (new `src/client/src/codebox.ts`)

One component, used three times (HTML · card shader · wall shader):

- line-number gutter synced to scroll, mono font, focus ring, fixed height
  with resize handle
- `Tab` inserts 2 spaces; `Ctrl/Cmd+Enter` applies
  (put / apply-to-card / apply-to-wall)
- **load from file** button — opens a `.html` / `.glsl` / `.txt` file into
  the box
- footer status line: quiet "ready" or the same compile-error text the
  `hud-note` shows today

## 4. Status pill + cell menu polish

- Pill: `my wall · 3 × 2 at (-4, 2)` — keeps the exact `hud-target` format
  for the select check; idle fade retained.
- Cell menu: same classes / `data-act` attributes, restyled glass look;
  add-flyout flips upward near the bottom edge; clamp after measuring fixed
  for bottom-anchored positions.

## 5. Camera homing at (0, 0)

- `Spaces.goTo()` (dock buttons *and* the zoom-out-confirm switch) now always
  lands centred: jump to `(0, 0, ENTRY_ZOOM × LANDING_FROM)` then settle to
  `ENTRY_ZOOM`. The remembered per-wall pan centres are removed.
- First page load already starts at `(0, 0, 1)` — consistent with that.
- The 8 default private cards re-compose so the wall reads centred around
  the origin (today's grid sits shifted-left only to dodge the panel that's
  being deleted; card ids unchanged so saved layouts still backfill their
  demo content).

## 6. Clearance & welcome

- Welcome overlay restyled (hints as a tidy grid, key chips) and made
  reopenable from the dock's help; the `#welcome` / `.welcome__start`
  selectors stay.
- Tokens in `index.html` unchanged; new styles live in `hud.css`.

## 7. Checks & docs

- Preserved ids/classes keep `verify-select` and `measure` behaviour
  byte-identical. Only the readiness hooks change: `#hud-panel` → `#dock` in
  `verify-build`, `verify-select`, `measure`; the "panel has 3 sections"
  assertion becomes a dock assertion.
- Run: `npm run check` → `npm run build` → preview on 4173 → `verify:build`,
  `verify:select`, `measure`.
- README ("How to use it") and `src/README.md` updated to describe the dock
  and CodeBox.

## Net effect

The wall chrome shrinks from a 300px developer column to one unobtrusive
dock; code entry gets a real editor box with file loading and inline
errors; entering either wall always starts at (0, 0) centred.

## File-level summary

- **new** `src/client/src/codebox.ts` — the code editor component
- **new** `src/client/src/dock.ts` — the dock and its popovers
- **edit** `src/client/src/wall.ts` — drop the dev panel, wire the dock
- **edit** `src/client/src/spaces.ts` — home to (0, 0) on every entry
- **edit** `src/client/src/layouts.ts` — re-centred default private layout
- **edit** `src/client/index.html`, `src/client/src/hud.css` — styles
- **edit** `scripts/verify-build.mjs`, `scripts/verify-select.mjs`,
  `scripts/measure.mjs` — readiness hook only
- **edit** `README.md`, `src/README.md` — how to use it
