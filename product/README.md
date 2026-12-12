# Today Wall: product requirements

## The problem

A student's day is spread over many tools: a timetable app, a to-do list,
a campus feed, group chats and a cloud drive. Each one is a flat list that
nobody enjoys opening, and none of them is connected to the others or to
the people around the student.

## The product

**Today Wall** is a spatial web app: one full-screen wall instead of a
list of apps. Where you are on the wall decides what you see.

- **The public wall** is what every viewer sees first: campus news,
  events and short comments, with the weather and the time. Homes appear
  as small markers.
- **Your own wall** is at your home coordinates: your widgets, notes,
  photos and pinned cards, in the look you chose.
- **Zoom is navigation.** Zooming out of your wall brings you to the
  public wall; zooming in at your home brings you back. A short,
  confirmed zoom switches, so it does not happen by accident.
- **Friend groups** get a shared region of the wall where members pin
  cards and see each other's changes live.

## For whom

Students on campus, on a laptop or a desktop, who want the day's
information in one place and in a form they can arrange themselves. The
demo runs on PCs with a mouse and keyboard; touch is a later step.

## What makes it different

- **A wall, not a feed.** Cards keep their place, so the same card is
  found at the same spot every day.
- **Shaders.** Any card can carry a GLSL shader, and so can the whole
  wall. A shader reacts to live data: rain on the wall when it rains,
  a glow around a card whose countdown is nearly over. The user writes
  one `effect` function and nothing else. (Cards drawn by user-written
  canvas code are a plan for later, not built.)
- **The look follows the data.** Themes change with the weather and the
  time of day.

## Requirements

### Must have for the demo

| # | Requirement | Status |
| --- | --- | --- |
| 1 | Pan and zoom on one canvas, with mouse and touch | Done with the mouse; touch is not part of the demo |
| 2 | Cells: select one, drag over several, resize by typing | Done |
| 3 | Custom HTML placed in a selection as one card, up to 10 × 5 cells | Done, on the private wall (4 × 3 on the public wall) |
| 4 | A shader on any card; several in a row; a shader over the whole wall | Done; shaders survive a reload and reach every viewer |
| 5 | A public wall with news, events and comments | News live from the Bingyan poller (none without a key); events placed by the admin; comments next |
| 6 | A private wall with weather, timetable, to-dos and marks | Weather + live timetable from the Bingyan feed; clock, countdown and notes |
| 7 | Comments that expire | Built in the server's card pipeline; no composer in the UI yet |
| 8 | Accounts; a wall belongs to its owner and only they see it | Done: register/login in the dock, home grids on the server, the wall follows the account from browser to browser |
| 9 | Friend groups with a shared wall, invitations and live updates | Done: invite popover with code + QR, shared grid midway between homes |
| 10 | Weather and campus news from live sources | Done: the server polls both; without a key there is no news, and the weather needs none |
| 11 | Admin tools: hide reported cards, edit the public wall | Done: reports popover, hide/restore, and the public wall answers to the admin's edit window |

### Should have

- Themes that follow the weather and the time of day
- Exporting a wall as an image
- Links that open the wall at a location
- Admin tools to hide cards and review reports

### Will not have for the demo

- Native apps
- Browsers other than Chrome
- Themes written by users; themes are provided by the tool

## Cards

| Kind | Where | Content |
| --- | --- | --- |
| `news` | Public wall | Title, source, time and summary of a campus post |
| `event` | Public wall, groups | Title, date and time, place |
| `comment` | Public wall, groups | A short message that expires |
| `note` | Private wall, groups | Text in a paper or sticker style |
| `photo` | Private wall, groups | An uploaded image with a caption |
| `widget` | Private wall | Weather, clock, timetable, to-dos, countdown |

## Permissions

- **Public:** anyone can view. Posting and editing answer to the
  account: the admin may add, change and move cards, and hide a card
  that was reported; other signed-in users may report one.
- **Group:** only members can view and post. A member's role decides
  whether they can edit.
- **Private:** only the owner can view.

Every rule is enforced by the server, for initial loads, for live updates
and for images. A client never receives content it may not see.

## Demo scenario

1. The wall opens on the public wall: campus news, events and comments
   left that morning, with the weather and the time.
2. The student zooms in at home. After a moment of holding the zoom, the
   private wall appears: the next class, the weather and a countdown.
3. The student selects a few cells and puts a note there, then places a
   shader on a card and one over the whole wall.
4. A friend is invited. The friend's home appears nearby and a group wall
   opens between them.
5. Both pin a note to the group wall and watch it appear on the other's
   screen.

## Measures of success

- A first-time user reaches their own wall within ten seconds.
- The wall runs at 60 frames per second while a card shader and a wall
  shader animate.
- Text in a card is sharp when zoomed in.

## Track

Built for the Bingyan hackathon. It fits both tracks: a campus product,
and one where people interact on a shared wall.
