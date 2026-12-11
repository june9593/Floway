import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

import { test } from 'vitest';

import { createNodeSqliteDatabase } from '../src/node-sqlite-database.ts';
import { assertEquals, assertRejects } from '@floway-dev/test-utils';

const withTempDb = async (fn: (dbPath: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'node-sqlite-db-'));
  try {
    await fn(join(dir, 'test.db'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

test('batch rolls back on mid-batch failure', () => withTempDb(async path => {
  const db = createNodeSqliteDatabase(path);
  await db.prepare('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)').run();
  await db.prepare('INSERT INTO t (id, name) VALUES (?, ?)').bind(1, 'a').run();

  await assertRejects(
    () => db.batch!([
      db.prepare('INSERT INTO t (id, name) VALUES (?, ?)').bind(2, 'b'),
      // Duplicate primary key — fails after the first succeeds.
      db.prepare('INSERT INTO t (id, name) VALUES (?, ?)').bind(1, 'dup'),
    ]),
  );

  const rows = await db.prepare('SELECT id FROM t ORDER BY id').all<{ id: number }>();
  // Only the pre-batch insert should remain — the in-batch INSERT(id=2) was rolled back.
  assertEquals(rows.results, [{ id: 1 }]);
}));

test('concurrent batch calls do not interleave transactions', () => withTempDb(async path => {
  // Regression: an `await` between BEGIN and COMMIT used to yield a microtask,
  // letting a second batch call's BEGIN run while the first transaction was
  // still open and trip "cannot start a transaction within a transaction".
  const db = createNodeSqliteDatabase(path);
  await db.prepare('CREATE TABLE t (id INTEGER PRIMARY KEY)').run();

  await Promise.all([
    db.batch!([db.prepare('INSERT INTO t (id) VALUES (?)').bind(1)]),
    db.batch!([db.prepare('INSERT INTO t (id) VALUES (?)').bind(2)]),
  ]);

  const rows = await db.prepare('SELECT id FROM t ORDER BY id').all<{ id: number }>();
  assertEquals(rows.results, [{ id: 1 }, { id: 2 }]);
}));

test('waits for transient cross-connection locks', () => withTempDb(async path => {
  const db = createNodeSqliteDatabase(path);
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY)');

  // DatabaseSync blocks this event loop, so another thread must release the lock.
  const lockHolder = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(workerData);
    db.exec('BEGIN IMMEDIATE');
    parentPort.postMessage('locked');
    parentPort.once('message', () => {
      setTimeout(() => {
        db.exec('COMMIT');
        db.close();
        parentPort.postMessage('released');
        parentPort.close();
      }, 250);
    });
  `, { eval: true, workerData: path });
  try {
    assertEquals(await once(lockHolder, 'message'), ['locked']);
    const released = once(lockHolder, 'message');
    lockHolder.postMessage('release');
    await db.prepare('INSERT INTO t (id) VALUES (?)').bind(1).run();
    assertEquals(await released, ['released']);
    assertEquals(await db.prepare('SELECT id FROM t').first<{ id: number }>(), { id: 1 });
  } finally {
    await lockHolder.terminate();
  }
}));
