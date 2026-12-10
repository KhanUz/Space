// Migration: idempotent. Safe to run on every boot (PLAN.md 6.1).

import type { Db } from './db.ts';

/** Ensure the one row the world needs: the public grid. */
export function migrate(db: Db): void {
  if (!db.publicGridId()) {
    db.gridCreate({
      id: 'grid:public',
      kind: 'public',
      originX: -10000,
      originY: -10000,
      w: 20000,
      h: 20000,
      internal: true,
    });
  }
}
