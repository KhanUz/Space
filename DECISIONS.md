# Today Wall — implementation decisions

## D1 — SQLite replaces MongoDB (Dec 10)

`PLAN.md` rev 2 fixed MongoDB (docker-compose with mongo:7). The user asked
for a re-evaluation for the demo deployment; SQLite wins on every axis that
matters here, so `mongodb` → `node:sqlite` in the dependency whitelist and
§6.1 collections → tables. Docker stays, but the deployment is **one
container** (the app) plus one volume; MongoDB is not deployed.

- **Fit to the data model.** §6.1 is foreign-key joins all the way down
  (`grid_access`, `group_members`, …). Mongo needs `$lookup` aggregations
  or sequential queries per permission check; SQL is one JOIN —
  `idea.md` itself says "permissions are SQL joins against the access
  table".
- **Card expiry needs a push, not just a deletion.** Mongo's TTL index
  deletes silently; the demo needs `card:expired` socket events so clients
  animate the card away. A periodic sweep is required either way, so the
  TTL index bought nothing.
- **AI/agent workflow.** One file. Tests run on the real code path with
  `:memory:` databases, seed/repair with plain SQL, no daemon to babysit.
  PLAN's "if Docker is unavailable, tests must mock the DB" pain point
  disappears.
- **Zero native build risk.** `node:sqlite` is built into Node 24+; no
  compilation step in Docker, no prebuilt-binary downloads.
- Demo scale (hundreds of cards, dozens of users) is far below where
  SQLite's single-writer model hurts. WAL mode keeps readers concurrent.
- Phase 2 escape hatch: the storage layer is isolated in
  `src/server/src/db.ts`; swapping in another engine later is contained.

## D2 — Load check with 500 seeded cards (Dec 10)

PLAN M6 item 4 asks for a load check before the rehearsal: 500 seeded
cards, pan FPS and snapshot latency recorded here. `LOAD=500
scripts/seed.mjs` adds the 500 (note/comment/news rows far from the
origin, no two cards share a cell); a plain seed adds none, which gives
the baseline. Both runs
below used the same built app, headless Chrome (software raster) and one
machine, so the numbers are relative, not absolute.

| State | Cards in snapshot | Snapshot (curl, 3 runs) | Pan paints/s (10 gestures × 150 ms) |
| --- | --- | --- | --- |
| Unseeded baseline | 5 | 3.8 / 0.9 / 0.7 ms | 38.4 |
| Seeded load world | 505 | 5.8 / 3.5 / 2.8 ms | 44.0 |

- **Snapshot latency stays far under the 150 ms budget** even with the
  500 in the world: the JSON answer grows from 2 KB to 199 KB and the
  worst run was under 6 ms.
- **Pan paints do not degrade** — the seeded average is within the noise
  of the baseline (both are headless-frame-bound, ~9 frames per 150 ms
  gesture). Reading the world costs nothing on top at this scale.
- Nothing here is worth fixing worst-offender-wise; the pan and snapshot
  path through `visibleGridIdsFor` + one JOIN does the job for the demo
  and well beyond the booth scale.
- `scripts/load-pan.mjs` reproduces the pan number; `measure.mjs` keeps
  covering the shader states.

## D3 — Each account's wall stays its own (Dec 13)

Found the night before the booth: after the admin edited the personal
wall and signed out, the next account to sign in on the same browser
was shown the admin's wall. Two rules fix it, both in the client
(`wall.ts`, `syncAccount` and `applyProfile`):

- **The browser's cache belongs to whoever was last on screen.** A page
  that opens signed in holds that account's wall, so it is not copied
  as "the guest's wall" any more. The guest set that sign-out restores
  is the standard set instead.
- **A sign-in starts from the standard set.** The account's saved shelf
  goes on top of it. Before, an account with nothing saved kept what was
  on screen, which was the previous account's wall, and its first save
  stored that wall under the new account.

The server part was already right: `prefs` rows are keyed by user id,
and only the signed-in account's rows are read or written. The check
is the last section of `scripts/verify-auth.mjs`.
