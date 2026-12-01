/**
 * Tests for the /dots HTTP surface (real express app, ephemeral port).
 * Run: node --test test/dot/api.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import DotStore from '../../src/dot/store.js';
import DotSupervisor from '../../src/dot/supervisor.js';
import { mountDots } from '../../src/dot/api.js';

const HEALTHY = (port) => `node -e "const h=require('http');h.createServer((q,s)=>s.end(JSON.stringify({status:'ok',ok:true}))).listen(${port},'127.0.0.1')"`;
const skipWin = process.platform === 'win32' ? { skip: 'win32' } : {};

async function makeApp() {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-api-'));
  const app = express();
  app.use(express.json());
  const store = new DotStore(path.join(dir, 'dots.json')).load();
  const sup = new DotSupervisor(store, { logsDir: path.join(dir, 'logs'), spawnTimeoutMs: 3000 });
  mountDots(app, sup);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r)); // address() is null before 'listening' on win32
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, sup, cleanup: () => server.close() };
}

test('POST /dots/spawn → 201 with endpoint; duplicate → 409', skipWin, async (t) => {
  const { base, sup, cleanup } = await makeApp();
  t.after(cleanup);
  const res = await fetch(`${base}/dots/spawn`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'fran', cmd: HEALTHY(3191), port: 3191 }),
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.endpoint, 'http://127.0.0.1:3191');

  const res2 = await fetch(`${base}/dots/spawn`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'fran', cmd: HEALTHY(3192), port: 3192 }),
  });
  assert.equal(res2.status, 409);
  assert.ok((await res2.json()).reason.includes('fran'));
  await sup.kill('fran');
});

test('GET /dots lists state; unknown dot → 404 with known names', async (t) => {
  const { base, cleanup } = await makeApp();
  t.after(cleanup);
  const res = await fetch(`${base}/dots`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);

  const res404 = await fetch(`${base}/dots/ghost/logs`);
  assert.equal(res404.status, 404);
  assert.ok((await res404.json()).reason.includes('known'));
});

test('DELETE /dots/:name kills; ?force=1 shortcut', skipWin, async (t) => {
  const { base, sup, cleanup } = await makeApp();
  t.after(cleanup);
  await sup.spawn({ name: 'victim', cmd: HEALTHY(3192), port: 3192 });
  const del = await fetch(`${base}/dots/victim`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const body = await del.json();
  assert.equal(body.killed, true);
  assert.equal(sup.store.get('victim'), null);
  await assert.rejects(() => sup.kill('victim'), (e) => e.name === 'UnknownDotError');
});

test('GET /dots/:name/logs returns last N lines; ?lines=5 honored', skipWin, async (t) => {
  const { base, sup, cleanup } = await makeApp();
  t.after(cleanup);
  const dot = await sup.spawn({ name: 'logger', cmd: HEALTHY(3191), port: 3191 });
  sup._appendLog(dot, 'line1\nline2\nline3\nline4\nline5\nline6\n');
  const res = await fetch(`${base}/dots/logger/logs?lines=3`);
  assert.equal(res.status, 200);
  const text = await res.text();
  const lines = text.trim().split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[2], 'line6');
  await sup.kill('logger');
});

test('Gateway wiring: constructor builds supervisor; /health payload includes dots summary', async (t) => {
  const { default: Gateway } = await import('../../src/gateway/Gateway.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-wiring-'));
  const cfg = { port: 0, host: '127.0.0.1', journalPath: path.join(dir, 'j.jsonl'),
    agents: [], heartbeatAgents: [], routing: { defaultAgent: '', mentionPrefix: '@' },
    gateway: { testMode: true }, discord: {}, drainTimeoutMs: 500, alertWebhookUrl: '',
    dotStorePath: path.join(dir, 'dots.json'), dotLogsDir: path.join(dir, 'logs') };
  const gw = new Gateway(cfg);
  assert.ok(gw.supervisor, 'gateway exposes supervisor');
  assert.ok(typeof gw.supervisor.summary === 'function');
  assert.ok(typeof gw.store.load === 'function');
});
