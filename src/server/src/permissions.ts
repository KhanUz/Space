// Permissions — the single source of truth (PLAN.md 6.5). Every route,
// socket emission and image stream asks this module; there is no
// permission logic anywhere else.

export type Role = 'view' | 'edit' | 'owner';

export interface PermDb {
  gridsAll(): Array<{
    id: string;
    kind: string;
    ownerId?: string;
    groupId?: string;
  }>;
  gridsForUser(userId: string): Array<{ gridId: string; role: string }>;
  gridAccessGrant(gridId: string, userId: string, role: string): void;
  gridGet(id: string): { id: string; kind: string; ownerId?: string; groupId?: string } | undefined;
  groupMembersOf(groupId: string): Array<{ userId: string; role: string }>;
  groupMemberAdd(groupId: string, userId: string, role: string): void;
  userById(id: string): { id: string; username: string; displayName: string; isAdmin: boolean } | undefined;
}

const n2 = (v: unknown) => (v as string) ?? undefined;

/** Which grids a viewer may read, and in what role.
 * The anonymous viewer reads only the public grid.
 * An explicit grid_access grant shares a private grid (view or edit). */
export function visibleGridIdsFor(viewer: string | null, db: PermDb): Map<string, Role> {
  const out = new Map<string, Role>();
  const grants = viewer === null ? [] : db.gridsForUser(viewer);
  const granted = (gridId: string) => grants.find((g) => g.gridId === gridId);

  for (const g of db.gridsAll()) {
    if (g.kind === 'public') out.set(g.id, 'view');
    else if (g.kind === 'home') {
      if (n2(g.ownerId) === viewer) out.set(g.id, 'owner');
      const grant = granted(g.id);
      if (grant && !out.has(g.id)) out.set(g.id, grant.role as Role);
    } else if (g.kind === 'group') {
      const member = db.groupMembersOf(n2(g.groupId)!).find((m) => m.userId === viewer);
      if (member) out.set(g.id, member.role === 'owner' ? 'owner' : 'edit');
      else {
        const grant = granted(g.id);
        if (grant && !out.has(g.id)) out.set(g.id, grant.role as Role);
      }
    }
  }
  return out;
}

export function canRead(viewer: string | null, gridId: string, db: PermDb): boolean {
  return visibleGridIdsFor(viewer, db).has(gridId);
}

export function canWrite(viewer: string | null, gridId: string, db: PermDb): boolean {
  const role = visibleGridIdsFor(viewer, db).get(gridId);
  if (!role) return false;
  // Public: only the platform admin writes it — everyone else reads.
  // Private grids need edit or owner.
  const grid = db.gridGet(gridId);
  if (grid?.kind === 'public') {
    if (viewer === null) return false;
    return Boolean(db.userById(viewer)?.isAdmin);
  }
  return role === 'owner' || role === 'edit';
}

export function roleIn(viewer: string | null, gridId: string, db: PermDb): Role | 'none' {
  return visibleGridIdsFor(viewer, db).get(gridId) ?? 'none';
}
