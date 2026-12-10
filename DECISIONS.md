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
