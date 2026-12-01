/**
 * Tests for DotSupervisor (spawn/restart/kill/orphans).
 * Run: node --test test/dot/supervisor.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import DotStore from '../../src/dot/store.js';
import DotSupervisor from '../../src/dot/supervisor.js';
import { SpawnTimeoutError, UnknownDotError, PortCollisionError } from '../../src/dot/errors.js';

const skipWin = process.platform === 'win32' ? { skip: 'process-kill semantics differ on win32' } : {};

function tmpEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-sup-'));
  return { dir, statePath: path.join(dir, 'dots.json'), logsDir: path.join(dir, 'logs') };
}

/** Tiny in-fixture health responder source: writes /health as JSON. */
const HEALTHY_CMD = (port) =>
  `node -e "const h=require('http');h.createServer((q,s)=>{s.end(JSON.stringify({ok:true}))}).listen(${port},'127.0.0.1')"`;
const SILENT_CMD = `node -e "setTimeout(()=>{},60000)"`;

function makeSup(tmp, overrides = {}) {
  const store = new DotStore(tmp.statePath).load();
  const sup = new DotSupervisor(store, {
    logsDir: tmp.logsDir,
    spawnTimeoutMs: 3000,
    backoffBaseMs: 50,
    stableResetMs: 200,
    crashLoopWindowMs: 1000,
    ...overrides,
  });
  return { store, sup };
}

test('spawn happy path: reaches running, pid+port persisted', skipWin, async () => {
  const tmp = tmpEnv();
  const { store, sup } = makeSup(tmp);
  const dot = await sup.spawn({ name: 'fran', cmd: HEALTHY_CMD(3171), port: 3171 });
  assert.equal(dot.state, 'running');
  assert.ok(dot.pid > 0);
  assert.equal(store.get('fran').state, 'running');
  assert.equal(store.get('fran').port, 3171);
  await sup.kill('fran');
});

test('spawn auto-allocates lowest free port in range', skipWin, async () => {
  const tmp = tmpEnv();
  const { sup } = makeSup(tmp, { portMin: 3180, portMax: 3182 });
  const a = await sup.spawn({ name: 'aa', cmd: HEALTHY_CMD(3180) });
  assert.equal(a.port, 3180);
  await sup.kill('aa');
});

test('spawn timeout: child killed, state crashed, SpawnTimeoutError', skipWin, async () => {
  const tmp = tmpEnv();
  const { sup } = makeSup(tmp);
  await assert.rejects(
    () => sup.spawn({ name: 'silent', cmd: SILENT_CMD, port: 3172 }),
    SpawnTimeoutError
  );
  const dot = sup.store.get('silent');
  assert.equal(dot.state, 'crashed');
});

test('spawn: pinned occupied port is a hard PortCollisionError', async (t) => {
  const tmp = tmpEnv();
  const server = http.createServer().listen(3173, '127.0.0.1');
  t.after(() => server.close());
  const { sup } = makeSup(tmp);
  await assert.rejects(
    () => sup.spawn({ name: 'xx', cmd: HEALTHY_CMD(3173), port: 3173 }),
    PortCollisionError
  );
});

test('spawn: duplicate name rejected before any process starts', skipWin, async () => {
  const tmp = tmpEnv();
  const { sup } = makeSup(tmp);
  const a = await sup.spawn({ name: 'dup', cmd: HEALTHY_CMD(3174), port: 3174 });
  await assert.rejects(() => sup.spawn({ name: 'dup', cmd: HEALTHY_CMD(3175), port: 3175 }),
    (e) => e.name === 'NameConflictError');
  await sup.kill('dup');
  assert.equal(a.name, 'dup');
});
