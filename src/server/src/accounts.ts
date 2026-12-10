// Accounts: one helper used by the auth routes, the seed script and the
// tests, so every user registers the same way.

import { randomUUID, createHash } from 'node:crypto';
import type { Db } from './db.ts';

/** Username rules: 3–20 chars, letters, digits, underscore. */
export const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
/** PINs are 4–8 digits. */
export const PIN_RE = /^\d{4,8}$/;

/** How far apart homes sit, so two walls never share cells. */
export const HOME_SPACING = 24;

/** How far from the centre the spiral search looks for a free home. */
export const SPIRAL_TURNS = 20;

/** Deterministic placeholder for users created without a PIN (tests/seed). */
function placeholderHash(id: string): string {
  return `scrypt$1$1$1$00$${createHash('sha256').update(id).digest('hex')}`;
}

/** The first free home on a spiral around the origin. */
export function nextHomeCoordinates(db: Db): { x: number; y: number } {
  const taken = new Set(
    db.gridsAll()
      .filter((g) => g.kind === 'home')
      .map((g) => `${g.originX},${g.originY}`),
  );
  for (let ring = 0; ring <= SPIRAL_TURNS; ring++) {
    for (const [x, y] of spiralEdge(ring)) {
      const key = `${x * HOME_SPACING},${y * HOME_SPACING}`;
      if (!taken.has(key)) return { x: x * HOME_SPACING, y: y * HOME_SPACING };
    }
  }
  return { x: 0, y: 0 };
}

/** The cells on the edge of ring r, clockwise from the top-left. */
function spiralEdge(r: number): Array<[number, number]> {
  if (r === 0) return [[0, 0]];
  const out: Array<[number, number]> = [];
  for (let x = -r; x <= r; x++) out.push([x, -r]);
  for (let y = -r + 1; y <= r; y++) out.push([r, y]);
  for (let x = r - 1; x >= -r; x--) out.push([x, r]);
  for (let y = r - 1; y >= -r + 1; y--) out.push([-r, y]);
  return out;
}

export interface RegisterArgs {
  username: string;
  pin: string;
  displayName: string;
}

export interface RegisteredUser {
  id: string;
  username: string;
  displayName: string;
  home: { x: number; y: number };
  gridId: string;
  isAdmin: boolean;
}

/** Create a user and their home grid on a free spiral spot. One code path
 * for auth routes, the seed script and tests.
 * `pinHash` comes from hashPin(); userCreate always stores one. */
export function registerUser(
  db: Db,
  args: RegisterArgs,
  opts: { id?: string; isAdmin?: boolean; pinHash?: string } = {},
): RegisteredUser {
  const id = opts.id ?? randomUUID();
  const home = nextHomeCoordinates(db);
  db.userCreate(id, args.username, args.displayName, opts.pinHash ?? placeholderHash(id));
  const gridId = `home:${id}`;
  db.gridCreate({
    id: gridId,
    kind: 'home',
    ownerId: id,
    originX: home.x,
    originY: home.y,
    w: 8,
    h: 8,
    internal: true,
  });
  db.gridAccessGrant(gridId, id, 'owner');
  return {
    id,
    username: args.username,
    displayName: args.displayName,
    home,
    gridId,
    isAdmin: opts.isAdmin ?? false,
  };
}
