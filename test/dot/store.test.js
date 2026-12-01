/**
 * Tests for DotStore (dot state persistence).
 * Run: node --test test/dot/store.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import DotStore, { isPortFree, findFreePort } from '../../src/dot/store.js';
import { NameConflictError, PortCollisionError, StateCorruptError } from '../../src/dot/errors.js';

function tmpStorePath(name = 'dots.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-store-'));
  return path.join(dir, name);
}

function makeDot(name, overrides = {}) {
  return { id: 'd00001', name, state: 'running', cmd: 'node x.js', cwd: '/tmp',
    port: 3100 + name.length, host: '127.0.0.1', pid: null,
    createdAt: new Date().toISOString(), startedAt: null,
    restarts: 0, lastExit: null, logFile: 'data/logs/x.log', ...overrides };
}

test('load: missing file yields empty store', () => {
  const s = new DotStore(tmpStorePath('missing.json')).load();
  assert.deepEqual(s.list(), []);
});

test('load: corrupt JSON throws StateCorruptError naming the path', () => {
  const p = tmpStorePath();
  fs.writeFileSync(p, '{not json');
  assert.throws(() => new DotStore(p).load(), (e) =>
    e instanceof StateCorruptError && e.message.includes(p));
});

test('save/load roundtrip preserves all fields', () => {
  const p = tmpStorePath();
  const s = new DotStore(p).load();
  const dot = makeDot('fran', { restarts: 2, lastExit: { code: 1, signal: null, at: 't' } });
  s.data.dots.push(dot); s.save();
  const s2 = new DotStore(p).load();
  assert.deepEqual(s2.get('fran'), dot);
});

test('save leaves no .tmp file behind (atomic tmp+rename)', () => {
  const p = tmpStorePath();
  const s = new DotStore(p).load();
  s.data.dots.push(makeDot('a')); s.save();
  assert.equal(fs.existsSync(`${p}.tmp`), false);
  assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).dots.length, 1);
});

test('id allocation: 100 unique ids, d + 5 hex', () => {
  const s = new DotStore(tmpStorePath()).load();
  const ids = new Set();
  for (let i = 0; i < 100; i++) ids.add(s.allocateId());
  assert.equal(ids.size, 100);
  for (const id of ids) assert.match(id, /^d[0-9a-f]{5}$/);
});

test('name validation rejects bad slugs', () => {
  const s = new DotStore(tmpStorePath()).load();
  for (const bad of ['2bad', 'has space', 'x'.repeat(33), 'UPPER']) {
    assert.throws(() => s.validateName(bad), NameConflictError);
  }
  assert.equal(s.validateName('fran'), 'fran');
  assert.equal(s.validateName('a1'), 'a1');
});

test('duplicate name (live or stopped) conflicts', () => {
  const s = new DotStore(tmpStorePath()).load();
  s.data.dots.push(makeDot('fran'));
  assert.throws(() => s.validateName('fran'), NameConflictError);
  s.get('fran').state = 'stopped'; // stopped (non-live) entry still blocks reuse
  assert.throws(() => s.validateName('fran'), NameConflictError);
});

test('add rejects a duplicate name', () => {
  const s = new DotStore(tmpStorePath()).load();
  s.add(makeDot('fran'));
  assert.throws(() => s.add(makeDot('fran')), NameConflictError);
  assert.equal(s.list().length, 1);
});

test('update rejects patches to identity fields (name/id)', () => {
  const s = new DotStore(tmpStorePath()).load();
  s.add(makeDot('fran'));
  assert.throws(() => s.update('fran', { name: 'peggy' }), /cannot patch identity fields/);
  assert.throws(() => s.update('fran', { id: 'd99999' }), /cannot patch identity fields/);
  s.update('fran', { restarts: 3 }); // non-identity patch still works
  assert.equal(s.get('fran').restarts, 3);
  assert.equal(s.get('fran').name, 'fran');
});

test('remove deletes the entry and reports success/failure', () => {
  const s = new DotStore(tmpStorePath()).load();
  s.data.dots.push(makeDot('fran')); s.save();
  assert.equal(s.remove('fran'), true);
  assert.equal(s.remove('fran'), false);
});

function listen(port) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });
}

test('isPortFree: false for an occupied port, true after release', async () => {
  const srv = await listen(0); // OS-assigned
  const { port } = srv.address();
  assert.equal(await isPortFree(port), false);
  await new Promise((r) => srv.close(r));
  assert.equal(await isPortFree(port), true);
});

test('findFreePort skips taken ports in order', async () => {
  const srv = await listen(0);
  const { port } = srv.address();
  const free = await findFreePort(port, port + 5, new Set([port + 1]));
  assert.equal(free, port + 2);
  await new Promise((r) => srv.close(r));
});

test('findFreePort: exhausted range throws PortCollisionError', async () => {
  const srv = await listen(0);
  const { port } = srv.address();
  await assert.rejects(() => findFreePort(port, port, new Set()), PortCollisionError);
  await new Promise((r) => srv.close(r));
});
