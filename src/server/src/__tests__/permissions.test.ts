// Permission tests — the PLAN.md rule: tests before routes. They run on
// the real SQLite code path with an in-memory database, no daemon needed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, newId } from '../db.ts';
import { migrate } from '../migrate.ts';
import { registerUser } from '../accounts.ts';
import { canRead, canWrite, visibleGridIdsFor } from '../permissions.ts';
import { hashPin, verifyPin } from '../pin.ts';

/** A fresh world with three users: alice (owns g1), bob (member), carol (outsider). */
function world() {
  const db = openDb(':memory:');
  migrate(db);
  const alice = registerUser(db, { username: 'alice', pin: '1234', displayName: 'Alice' }, { pinHash: hashPin('1234') });
  const bob = registerUser(db, { username: 'bob', pin: '1234', displayName: 'Bob' }, { pinHash: hashPin('1234') });
  const carol = registerUser(db, { username: 'carol', pin: '1234', displayName: 'Carol' }, { pinHash: hashPin('1234') });
  db.groupCreate('g1', 'pair', alice.id, 'CODE1');
  db.gridGroupCreate('group:g1', 'g1', 0, 0, 12, 8);
  db.groupMemberAdd('g1', alice.id, 'owner');
  db.groupMemberAdd('g1', bob.id, 'member');
  return { db, alice, bob, carol };
}

test('public grid readable by all, writable by the admin only (PLAN 6.9)', () => {
  const { db, alice, bob } = world();
  const pub = db.publicGridId()!;
  assert.ok(pub, 'migrate created a public grid');
  assert.equal(canRead(null, pub, db), true);
  assert.equal(canWrite(null, pub, db), false, 'anonymous cannot write');
  assert.equal(canWrite(bob.id, pub, db), false, 'a signed-in non-admin cannot write either');
  // alice is this world's admin: the register deps grant it in prod; here it is set by hand.
  db.userSetAdmin(alice.id, true);
  assert.equal(canWrite(alice.id, pub, db), true, 'the admin writes the public wall');
});

test('home grid invisible to others, writable by owner', () => {
  const { db, alice, bob } = world();
  assert.equal(canRead(alice.id, alice.gridId, db), true);
  assert.equal(canWrite(alice.id, alice.gridId, db), true);
  assert.equal(canRead(bob.id, alice.gridId, db), false, 'bob cannot read alice home');
  assert.equal(canWrite(bob.id, alice.gridId, db), false);
  assert.equal(canRead(null, alice.gridId, db), false, 'anonymous cannot read home');
});

test('group grid readable and writable by members only', () => {
  const { db, alice, bob, carol } = world();
  assert.equal(canRead(alice.id, 'group:g1', db), true);
  assert.equal(canRead(bob.id, 'group:g1', db), true);
  assert.equal(canRead(carol.id, 'group:g1', db), false, 'non-member blocked');
  assert.equal(canWrite(alice.id, 'group:g1', db), true);
  assert.equal(canWrite(carol.id, 'group:g1', db), false);
});

test('visibleGridIdsFor lists exactly the right set', () => {
  const { db, alice } = world();
  const pub = db.publicGridId()!;
  const aliceViews = visibleGridIdsFor(alice.id, db);
  assert.deepEqual([...aliceViews.keys()].sort(), [pub, alice.gridId, 'group:g1'].sort());
  const anon = visibleGridIdsFor(null, db);
  assert.deepEqual([...anon.keys()].sort(), [pub].sort());
});

test('gridAccessGrant opens a home grid to another viewer (view role)', () => {
  const { db, alice, carol } = world();
  db.gridAccessGrant(alice.gridId, carol.id, 'view');
  assert.equal(canRead(carol.id, alice.gridId, db), true);
  assert.equal(canWrite(carol.id, alice.gridId, db), false, 'view cannot write');
});

test('registered users land on distinct spiral homes', () => {
  const { alice, bob } = world();
  assert.notDeepEqual(alice.home, bob.home);
});

test('pins hash and verify', () => {
  const h = hashPin('1234');
  assert.notEqual(h, '1234');
  assert.equal(verifyPin('1234', h), true);
  assert.equal(verifyPin('9999', h), false);
  assert.equal(verifyPin('1234', 'garbage'), false);
});

test('expired cards are filtered from alive reads and swept', () => {
  const { db } = world();
  const pub = db.publicGridId()!;
  const past = new Date(Date.now() - 1000).toISOString();
  const future = new Date(Date.now() + 60000).toISOString();
  db.cardCreate({
    id: newId(), gridId: pub, cx: 0, cy: 0, wCells: 1, hCells: 1, kind: 'comment',
    payload: { body: 'old' }, authorId: 'u-alice', createdAt: past, updatedAt: past,
    expiresAt: past, hidden: false,
  });
  db.cardCreate({
    id: 'c-live', gridId: pub, cx: 1, cy: 0, wCells: 1, hCells: 1, kind: 'comment',
    payload: { body: 'live' }, authorId: 'u-alice', createdAt: past, updatedAt: past,
    expiresAt: future, hidden: false,
  });
  assert.equal(db.cardsAlive([pub]).some((c) => c.id === 'c-exp'), false);
  const swept = db.sweepExpired(new Date().toISOString());
  assert.equal(swept.length, 1, 'one card swept');
  assert.equal(db.cardGet('c-live')?.id, 'c-live', 'live card survives the sweep');
});

test('overlap detection ignores expired cards and honours exceptId', () => {
  const { db, alice } = world();
  const pub = db.publicGridId()!;
  const future = new Date(Date.now() + 60000).toISOString();
  db.cardCreate({
    id: 'c-a', gridId: pub, cx: 0, cy: 0, wCells: 2, hCells: 1, kind: 'note',
    payload: {}, authorId: alice.id, createdAt: future, updatedAt: future,
    expiresAt: future, hidden: false,
  });
  assert.equal(
    db.cardOverlap({ gridId: pub, cx: 1, cy: 0, wCells: 1, hCells: 1 }),
    true,
    'overlap with alive card',
  );
  assert.equal(
    db.cardOverlap({ gridId: pub, cx: 1, cy: 0, wCells: 1, hCells: 1, exceptId: 'c-a' }),
    false,
    'own card is not an obstacle',
  );
  const past = new Date(Date.now() - 1000).toISOString();
  db.cardCreate({
    id: 'c-dead', gridId: pub, cx: 3, cy: 0, wCells: 1, hCells: 1, kind: 'note',
    payload: {}, authorId: alice.id, createdAt: past, updatedAt: past,
    expiresAt: past, hidden: false,
  });
  assert.equal(
    db.cardOverlap({ gridId: pub, cx: 3, cy: 0, wCells: 1, hCells: 1 }),
    false,
    'expired card is not an obstacle',
  );
});
