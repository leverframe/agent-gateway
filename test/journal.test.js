/**
 * Tests for MessageJournal (restart safety) and Router drain.
 * Run: node --test test/*.test.js
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import MessageJournal from '../src/gateway/journal.js';
import Router from '../src/router/Router.js';

const DAY = 24 * 60 * 60 * 1000;

function tmpJournalPath(name = 'journal.jsonl') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-gateway-journal-'));
  return path.join(dir, name);
}

test('begin records pending; finish completes; redelivery is a duplicate', () => {
  const j = new MessageJournal(tmpJournalPath()).load();

  assert.deepEqual(j.begin('m1', { username: 'jordan' }), { duplicate: false, resumed: false });
  assert.equal(j.pendingCount(), 1);

  j.finish('m1', 'done');
  assert.equal(j.pendingCount(), 0);
  assert.deepEqual(j.begin('m1'), { duplicate: true, resumed: false });
});

test('messages left pending by a previous run are detected as interrupted', () => {
  const p = tmpJournalPath();
  const run1 = new MessageJournal(p).load();
  run1.begin('lost', { username: 'jordan', content: 'do the thing' });
  run1.begin('done', { username: 'jordan', content: 'ok' });
  run1.finish('done', 'done');

  const run2 = new MessageJournal(p).load();
  assert.equal(run2.interrupted.length, 1);
  assert.equal(run2.interrupted[0].id, 'lost');
  assert.equal(run2.interrupted[0].meta.content, 'do the thing');
});

test('a redelivered interrupted message is resumed, not dropped', () => {
  const p = tmpJournalPath();
  new MessageJournal(p).load().begin('m', { username: 'jordan' });

  const run2 = new MessageJournal(p).load();
  // Platform replayed the event after restart: it never completed, so it
  // must be re-processable rather than treated as a duplicate.
  assert.deepEqual(run2.begin('m'), { duplicate: false, resumed: true });
  run2.finish('m', 'done');

  const run3 = new MessageJournal(p).load();
  assert.deepEqual(run3.begin('m'), { duplicate: true, resumed: false });
});

test('journal state survives process restarts via the JSONL file', () => {
  const p = tmpJournalPath();
  const run1 = new MessageJournal(p).load();
  run1.begin('persisted');
  run1.finish('persisted', 'done');

  const run2 = new MessageJournal(p).load();
  assert.deepEqual(run2.begin('persisted'), { duplicate: true, resumed: false });
});

test('compaction drops old terminal entries but keeps pending and recent', () => {
  const p = tmpJournalPath();
  const now = Date.now();
  const entries = [
    { id: 'old-done', status: 'done', ts: now - 8 * DAY, meta: {} },
    { id: 'recent-done', status: 'done', ts: now - 1000, meta: {} },
    { id: 'old-stuck', status: 'pending', ts: now - 8 * DAY, meta: {} },
  ];
  fs.writeFileSync(p, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');

  const j = new MessageJournal(p).load();
  assert.deepEqual([...j.entries.keys()].sort(), ['old-stuck', 'recent-done']);
  // Compacted file on disk matches in-memory state.
  const onDisk = fs.readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l).id);
  assert.deepEqual(onDisk.sort(), ['old-stuck', 'recent-done']);
});

test('corrupt journal lines are skipped without losing the rest', () => {
  const p = tmpJournalPath();
  const good = { id: 'good', status: 'done', ts: Date.now(), meta: {} };
  fs.writeFileSync(p, JSON.stringify(good) + '\nnot json at all\n\n' + JSON.stringify(good) + '\n');

  const j = new MessageJournal(p).load();
  assert.equal(j.entries.size, 1);
  assert.ok(j.entries.has('good'));
});

test('Router.drain waits for in-flight messages', async () => {
  const router = new Router({ agents: [] });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });

  const routed = router.routeMessage({
    target: 'nonexistent',
    content: 'hello',
    reply: async () => { await gate; },
  });
  assert.equal(router.inFlight.size, 1);

  const drained = router.drain(2000);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(router.inFlight.size, 1, 'message should still be in flight');

  release();
  assert.equal(await drained, 0);
  await routed;
  assert.equal(router.inFlight.size, 0);
});

test('Router.drain reports messages still in flight after timeout', async () => {
  const router = new Router({ agents: [] });
  const gate = new Promise(() => {}); // never resolves

  const routed = router.routeMessage({
    target: 'nonexistent',
    content: 'hello',
    reply: async () => { await gate; },
  });

  const remaining = await router.drain(50);
  assert.equal(remaining, 1);
  // Clean up without awaiting the hung promise.
  router.inFlight.clear();
  routed.catch(() => {});
});
