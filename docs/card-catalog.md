# Built-in card catalog

The cards that ship with Today Wall, as a demo checklist. Sizes are in cells
(1 cell = 162×100 world units, the golden ratio 1.618:1; largest card is 4×4 cells).

Each card has one of three renderers:

- **HTML** — the card is a DOM element with a template and CSS theme, drawn by `drawElementImage` or by the DOM-overlay fallback. This is the default.
- **Canvas-only** — drawn with Canvas 2D straight onto the world layer. No DOM, no snapshot. Works without a GPU.
- **WebGL** — HTML card with a WebGL effect layered over or under it. Optional: this device has no GPU, so every WebGL card must have a plain HTML fallback.

Existing cards are marked **built**. Everything else is proposed for the demo.

## Existing cards (built)

| # | Card | Kind | Renderer | Cells | Ratio | Shows |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | News | `news` | HTML | 1×1 | 1.618:1 | Source, time, headline, summary |
| 2 | Event | `event` | HTML | 1×1 | 1.618:1 | Date badge, title, place |
| 3 | Comment | `comment` | HTML | 1×1 | 1.618:1 | Author, short message, time left before it expires |
| 4 | Note | `note` | HTML | 2×1 | 3.236:1 (wide) | Title and a few lines of text |
| 5 | Photo | `photo` | HTML | 1×1 | 1.618:1 | An image with a caption |
| 6 | Widget frame | `widget` | HTML | 1×1, 1×2, 2×1 | any | Title, one big value, a list. Used today for weather, todo and marks |

## Notes and plans

| # | Card | Kind | Renderer | Cells | Ratio | Shows |
| --- | --- | --- | --- | --- | --- | --- |
| 7 | Sticky note | `note` | HTML | 1×1 | 1.618:1 | A short line on a paper sticker, slightly rotated |
| 8 | Long note | `note` | HTML | 1×2 | 0.809:1 (tall) | A page of text, scrolls inside the card |
| 9 | Checklist | `note` | HTML | 1×2 | 0.809:1 (tall) | Items with a checkbox each; taps toggle them |
| 10 | Plan for today | `note` | HTML | 2×1 | 3.236:1 (wide) | A horizontal day strip with three to five tasks |
| 11 | Week plan | `note` | HTML | 4×2 | 3.236:1 (wide) | Seven columns, one per day, with entries |
| 12 | Group plan | `note` | HTML | 2×2 | 1.618:1 | Tasks with the name of the friend who owns each |
| 13 | Link | `note` | HTML | 1×1 | 1.618:1 | Title and address of one page, opens on tap |
| 14 | Countdown | `mark` | Canvas-only | 1×1 | 1.618:1 | Days left until an exam, with a ring that fills |
| 15 | Goal progress | `mark` | Canvas-only | 2×1 | 3.236:1 (wide) | A bar per goal, e.g. "12 of 20 problems" |
| 16 | Grade marks | `mark` | HTML | 1×2 | 0.809:1 (tall) | One line per subject with its score |

## Timetable and to-dos

| # | Card | Kind | Renderer | Cells | Ratio | Shows |
| --- | --- | --- | --- | --- | --- | --- |
| 17 | Next class | `widget` | HTML | 1×1 | 1.618:1 | Name, room, minutes until it starts |
| 18 | Day timetable | `widget` | HTML | 1×2 | 0.809:1 (tall) | Today's classes as a vertical list, next one highlighted |
| 19 | Week timetable | `widget` | HTML | 4×3 | 2.157:1 (wide) | Full weekly grid |
| 20 | To-do list | `widget` | HTML | 1×2 | 0.809:1 (tall) | Items to tick, done ones struck through |
| 21 | Progress of the day | `widget` | Canvas-only | 1×1 | 1.618:1 | A sun arc for the day so far |

## Weather and time

| # | Card | Kind | Renderer | Cells | Ratio | Shows |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 22 | Weather now | `widget` | HTML | 1×1 | 1.618:1 | Temperature, sky and wind; plate follows the weather |
| 23 | Weather forecast | `widget` | HTML | 2×1 | 3.236:1 (wide) | The next few hours or days side by side |
| 24 | Rain on glass | `widget` | WebGL (fallback: HTML weather now) | 2×2 | 1.618:1 | The weather card with animated rain drops over it |
| 25 | Snowfall | `widget` | WebGL (fallback: HTML weather now) | 2×2 | 1.618:1 | The weather card with falling snow over it |
| 26 | Clock | `widget` | Canvas-only | 1×1 | 1.618:1 | Time with hands and the date |
| 27 | Time of day | `widget` | HTML | 2×1 | 3.236:1 (wide) | Greeting and palette that change from morning to night |

## Friends and groups

| # | Card | Kind | Renderer | Cells | Ratio | Shows |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 28 | Friends online | `widget` | HTML | 2×1 | 3.236:1 (wide) | Row of friend avatars; online ones glow |
| 29 | Group photo album | `photo` | HTML | 2×2 | 1.618:1 | A grid of up to four photos |
| 30 | Photo with caption | `photo` | HTML | 1×2 | 0.809:1 (tall) | One portrait photo with its caption below |
| 31 | Poll | `comment` | HTML | 2×1 | 3.236:1 (wide) | A question, options with live vote counts; expires |
| 32 | Shared file | `note` | HTML | 1×1 | 1.618:1 | Name, size and owner of one file |

## Custom

| # | Card | Kind | Renderer | Cells | Ratio | Shows |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 33 | Custom HTML | `note` | HTML | 1×1 to 4×4 | any | HTML the user wrote, cleaned by the allowlist. Private and group walls only |

## Custom: what the allowlist keeps

For card 33, the sanitizer keeps `mailto:` links as they are (the reader's
mail app opens) and `http:`/`https:` links opened in a new tab — the app
writes `target="_blank" rel="noopener noreferrer"` on them, so following a
link cannot navigate the wall away. Any other address (`javascript:`, data
URLs) loses its `href` and becomes plain text. Images stay on the app's own
`/images/` route.

## Demo order

1. Public wall: news (1), event (2), comment (3), poll (31) while it expires.
2. Private wall: weather now (22), next class (17), countdown (14), sticky note (7).
3. The same wall with a different weather or time, so the plates change.
4. Group grid: group plan (12), group photo album (29), shared file (32).
5. Optional, only on a machine with a GPU: rain on glass (24) and snowfall (25).

## Notes for building

- `mark` is a new card kind. It is not in `LayoutCard['kind']` or in the template table in `src/client/src/cards/render/index.ts` yet; add it there first.
- Cards 14, 15 and 21 are the only Canvas-only ones. They need a drawing function in the world layer and their own hit areas, because they do not go through the card templates.
- Cards 24 and 25 follow the pattern of the demos in `docs/hic/demos/` (`wishing-pond`, `snowfall`). Show the HTML version when WebGL is not available.
- Cards with tapping inside them (9, 20, 31) need interactive cards. Check `docs/hic/api-reference.md` for how taps reach a card drawn by `drawElementImage`.
