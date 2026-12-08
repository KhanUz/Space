# Today Wall

## Overview

**Today Wall** is a spatial web application drawn on one full-screen canvas. Zoomed out, it is a public wall that shows what is happening on campus right now: news, events and short-lived comments. Zoomed in to a user's home coordinates, it unfolds into a private wall that the user customizes with themes, widgets, notes and photos. Friend groups get shared grids beside their members' homes.

The canvas is divided by an invisible grid and a coordinate system. The backend is a single Node.js service written in TypeScript. It owns the world, decides what each viewer may see, keeps every live data source up to date and pushes changes to clients in real time.

## Problem

Students get their day from many disconnected tools: timetable apps, to-do lists, campus feeds, group chats and cloud drives. The information is flat, static and separated from the people it belongs to. No single place brings campus life, personal plans and a friend group's shared material together, and no interface moves smoothly between "what is happening" and "what is mine".

## Product Vision

- **One wall, from public to personal.** The same canvas shows campus life when zoomed out and the user's own day when zoomed in.
- **A wall that adapts.** Themes react to live information such as weather, time of day, the timetable and marks.
- **Friends share space, not only chats.** A friend group has a shared grid for notes, photos and plans.
- **Nothing piles up.** Public content expires, so the wall shows today, not history.

## Hackathon Positioning

Today Wall fits both competition tracks:

- **Campus Product:** It brings campus news, events, timetables, deadlines and study progress into one adaptive wall.
- **Multiplayer Interaction:** Users post to a common public wall, share group grids, see who is online and watch changes appear live.

## Core Concept: Zoom Is the Lens

The wall has two worlds with one transition between them.

- **The public wall** is what every viewer sees by default: live campus news, events and short comments, with the current weather and time. Homes appear as small markers.
- **The private wall** is the version of the canvas rendered when the viewer is at their own home coordinates: their widgets, notes, photos and pinned cards, in the themes they chose. Zooming toward the home marker plays a zoom-in animation, the public cards fade out, and the private wall fades in.
- **Zoom is navigation, not magnification.** Scrolling and dragging choose which part of the world is on screen; the client animates the camera between views so it *feels* like zooming. There is no free continuous zoom that magnifies content, which keeps text sharp and rendering cheap.

The database decides what the viewer is allowed to see, so a private wall stays private no matter how a viewer navigates.

## Spatial Model

- **World:** the whole canvas plane, measured in world units.
- **Cell:** the invisible unit of the coordinate system. Every position is expressed in cells.
- **Grid:** a rectangular region of cells with one owner and one access rule. Grids are public, home or group grids.
- **Home coordinates:** the cell where a user's home grid is anchored. Every user gets one on first launch.
- **Card:** anything drawn on the wall. A card belongs to one grid and sits at a cell position.

The public grid covers the whole world. Anyone with an account can post cards to its free cells. Home grids and group grids are reserved regions inside it where public posting is not allowed. A group grid is created next to its members' homes, so friends live side by side.

Cards render at two scales. On the public wall, every card collapses into a compact form: a marker for a home, an outline for a group grid, and a small standard-size card for public content. Inside a private wall or group grid, cards render at full size with their theme.

Opening a group moves the camera to its grid. It is the same canvas with different data loaded.

## Friend Groups

A friend group gets its own grid: a wall region shared by its members.

- Members pin notes, photos, links, to-dos and comments to the group grid.
- Every member sees changes live, and members who are viewing the grid are shown as present.
- A member invites others with a QR code or a link. An invitation carries a role: view or edit.
- Non-members see only a locked outline with the group's name.

## Cards and Themes

### Card kinds

| Kind | Where it appears | Content |
| --- | --- | --- |
| `news` | Public wall | Title, source, time and summary of a campus post |
| `event` | Public wall, group grids | Title, date and time, place |
| `comment` | Public wall, group grids | A short message that expires |
| `note` | Private wall, group grids | Text in a paper or sticker style |
| `photo` | Private wall, group grids | An uploaded image with a caption |
| `widget` | Private wall | Timetable, to-dos, weather, marks |

### Themes and slots

A theme defines how a kind of card looks. Themes are provided by the tool and never written by users. A theme has three parts:

- **Plates:** one background image per adaptive variant, for example sunny, rainy and nightly.
- **Slot layout:** where text, numbers and images go.
- **Signal bindings:** which live data each slot uses.

Users customize their private wall by choosing themes, placing cards anywhere inside their home grid and deciding what to pin.

### Signals

A signal is live data that the database keeps up to date. Themes bind slots to signals, so a card changes when its signal changes.

| Signal | Source | Example effect |
| --- | --- | --- |
| Weather | A weather API, refreshed on a schedule | The plate switches between weather variants and shows the temperature |
| Time of day | Computed on a schedule | Morning, day, evening and night palettes |
| Campus news | Bingyan Open API, refreshed on a schedule | New posts appear on the public wall |
| Timetable and to-dos | Entered by the user | The next class and the progress of the day |
| Marks and deadlines | Entered by the user | Exam countdown and progress toward a goal |
| Presence | Live connections | Friends who are online glow and show a status |

## Recommended MVP

### Core experience

1. A user opens the wall and sees the public wall with live news and comments.
2. Navigating to the home marker plays the zoom-in animation and unfolds the private wall with its widgets.
3. The user invites a friend with a QR code. The friend's home appears nearby and a group grid opens between them.
4. Both pin a note and a photo to the group grid and watch them appear on each other's screen.
5. They return to the public wall. One leaves a comment, and it disappears when it expires.

### MVP features

- Wall navigation with pan and scroll, a zoom-in animation into the private wall, and touch support
- Invisible cell grid and coordinate system, with public, home and group grids
- Public wall with campus news, events and expiring comments
- Private wall with a choice of themes and four widgets: timetable, to-dos, weather and marks
- Friend groups with shared grids, invitations with roles, live updates and presence
- Adaptive themes for at least weather and time of day
- Expiration of public comments, export of a wall as an image, and links that open the wall at a location
- Admin tools to hide cards and review reports

## Example Demo Scenario

Two students open Today Wall on their phones. The wall starts zoomed out, showing campus news and a few comments left that morning. One student zooms in to their home coordinates, and the private wall unfolds: the next class, the weather on a rain-themed plate and an exam countdown. The student invites a friend by QR code. The friend's home appears beside the first, and a group grid opens between them with a glowing border. One of them pins a photo and a note, and both appear on the other phone immediately. They zoom back out, leave the comment "Good luck on your exam!" on the public wall and watch it fade away when its time is up.

## Visual Language

The wall should feel calm and readable at every depth. Content should not compete equally for attention.

- **News:** strong color, headline layout, source and timestamp
- **Comment:** small sticker or graffiti look, slightly rotated
- **Event:** date badge, time and place
- **Note:** paper or card appearance
- **Photo:** framed print with a short caption
- **Widget:** compact panel whose colors follow the time of day and the weather
- **Markers:** colored dots, house icons and group outlines at far zoom
- **Locked grids:** dimmed outline with a lock icon

## Permissions and Sharing

Access is defined per grid and per card.

- **Public:** anyone can view. An account is needed to post.
- **Group:** only members can view or post. A member's role decides whether they can edit.
- **Private:** only the owner can view. The owner can invite friends with a view or edit role.

Every rule is enforced by the database, for initial queries, for live updates and for image requests. A client never receives content it is not allowed to see.

## Suggested Architecture

### Backend: one Node.js service

The backend is a single TypeScript process. It serves the client, owns the database and pushes live changes over WebSocket. Boring, well-understood tools keep the four-day build predictable, and the whole system runs as one container.

- **Fastify** serves the built client and a small REST surface for sessions, uploads and initial snapshots.
- **Socket.IO** carries live updates: clients join rooms for the grids in their viewport, and the server broadcasts inserts, updates and expirations only to sockets allowed to see them.
- **SQLite** (better-sqlite3, WAL mode) stores everything. Views and permissions are SQL joins against the access table; a periodic sweep deletes expired cards.
- **Zod** validates every write endpoint: positions, content lengths, expiration times, roles.
- **node-cron** refreshes external feeds: campus news from the Bingyan Open API and weather from a forecast API, both proxied server-side because their CORS policy blocks direct browser calls.
- **sharp** resizes and re-encodes uploaded photos before they are stored.

### Tables

- `users` — account, display name, home coordinates, online status
- `grids` — kind (public, home, group), origin cell, size, owner
- `grid_access` — viewer identity and role per grid, the single source of permissions
- `cards` — grid, cell position and size, kind, theme, variant, slot values, visibility, expiration
- `groups` and `group_members` — friend groups and their roles
- `invitations` — codes, targets and roles
- `widget_items` — timetable entries, to-dos and marks inside a private wall
- `reactions` and `reports` — lightweight social feedback and moderation

### Rendering: the wall is canvas with HTML cards

The client has two levels of UI. The **shell** (login, menus, composer) is plain DOM. The **wall** is one full-screen canvas with a small set of real DOM cards layered above it.

- The canvas draws the world: the invisible grid, markers, glow borders, connection lines between friends and weather effects.
- Cards are real DOM nodes positioned by the camera. Themes are CSS, so adaptive theming is a change of CSS variables driven by signals, text stays sharp at every scale and fonts need no rasterization.
- The camera transform is one `transform` on a world container, applied identically to the canvas layer and the card layer so they never drift.
- Custom shaders remain possible for decorative effects: a card's plate can be drawn by a WebGL shader keyed by theme and variant, while the DOM card supplies the text above it.

Two rasterization routes were considered and rejected for live rendering:

- **html2canvas-style rasterization** re-implements browser layout in JavaScript and is slow and error-prone, and rasterized cards blur when the view animates.
- **PixiJS HTMLText** rasterizes HTML strings into textures: impressive in demos, but textures blur on scale, cannot use external images without extra work and must be re-rendered on every content change, which fights adaptive themes that change with the weather or marks.

Rasterization keeps one legitimate role: the export feature, which renders a wall to an image on demand, client-side with `html-to-image` or server-side with `satori` and `resvg`.

### Themes, slots and signals

1. A theme is CSS: one stylesheet per kind of card, with a class per adaptive variant (for example `plate--sunny`, `plate--rainy`, `plate--night`).
2. The server computes each card's variant when its signals change and stores it on the card row; clients apply it by setting one class and a few CSS variables (`--plate`, `--tint`, `--accent`).
3. Slot values (title, time, temperature, image URL) are plain text nodes inside the card, so Chinese text and emoji render natively.
4. Because variants are CSS, a signal change animates: plates cross-fade and colors transition without a reload.

Vector plates (SVG backgrounds) are recommended for the first version because they stay crisp at any scale. HTML-in-canvas experiments can be revisited later for special effects without changing the data model.

### Card data

Each card stores:

- ID, grid, cell position and size
- Kind, theme and current variant
- Slot values: text, numbers and image references
- Author and visibility
- Creation time, last update and version
- Expiration time, and optional event time and place

### Expiration handling

The `cards` table stores an `expires_at` timestamp. Every read filters out expired rows, a periodic sweep deletes them, and the server pushes an `expired` event to the grids' rooms so clients animate the card away at the right moment, using the server's clock as the reference.

### Deployment

- Development runs one process: `node server.mjs` serves the client and the API on one port.
- Production is one Docker container on any small server, reachable at `http://IP:PORT`; no domain or TLS is required for the demo.
- Because booth visitors may be on the campus network, reachability must be tested from a phone early. The same container running on a laptop with a phone hotspot is the fallback.

## Administration

Administrators can hide abusive or inappropriate cards, review reports, block accounts, set rate limits and read a log of moderation actions. The first version can be a simple admin page with a list of reported cards.

## Safety and Technical Constraints

- Users never submit HTML, CSS or scripts. Themes and plates come from the tool, and users only choose themes and enter text and numbers.
- All user text is treated as plain text with length limits.
- Photos are uploaded through the server, resized and re-encoded before they are stored. Cards cannot reference external image URLs.
- The server validates every position: a card must lie inside a grid where its author may post.
- Permissions are enforced in one place and tested with two accounts before a new kind of card is released, so private content cannot leak through a socket event or an image URL.
- Public posting is rate-limited server-side, and expiration times are validated there.

## Features to Defer

- Free drawing and a shared whiteboard on group grids
- Group chat and threaded comments
- Themes written in HTML and CSS
- Search across public cards
- A large world with fog of war
- Timetables imported automatically for every user
- User-created themes and themes shared between users

## Future Extensions

- Official campus event feeds and announcements
- Location-based grids for buildings and campus areas
- AI-generated daily summaries, study prompts and theme suggestions
- Themes that follow the academic calendar
- Notifications when a friend posts to a shared grid
- Public guest grids for clubs and events

## Success Criteria

- A new user understands that zooming out shows the public wall and zooming in shows their own within 30 seconds.
- Panning and zooming stay smooth on a phone with several hundred cards on the wall.
- A change made by one user appears on another user's screen within a second.
- A theme visibly adapts to the weather or the time of day without a reload.
- A private card never reaches a viewer who is not allowed to see it, through any REST route, socket event or image URL.
- Two or more users can interact in a shared group grid during the booth demo.
- The repository includes clear deployment and implementation instructions.

## Short Pitch

> Today Wall is a campus wall you zoom into. Zoomed out, it is the shared public wall with today's news, events and short-lived comments. Zoom in to your home coordinates and it unfolds into a private wall that adapts to your weather, timetable and marks. Friend groups get shared grids beside their homes. One TypeScript service owns the map, enforces what each viewer may see and streams every change live, so the wall stays fast on any phone.
