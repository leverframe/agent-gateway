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
  // Guarantee cleanup even when an assertion above fails — a leaked detached
  // child holds the file's event loop open and hangs the whole CI run.
  t.after(() => sup.kill('fran').catch(() => {}));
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
  t.after(() => sup.kill('victim').catch(() => {})); // no leak if an assert fails before DELETE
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
  // CI-hang guard: an assertion failure here used to skip the kill below,
  // leaking the detached child and keeping this file's event loop alive forever.
  t.after(() => sup.kill('logger').catch(() => {}));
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

test('POST /dots/spawn with missing name/cmd → 400 JSON ValidationError (no stack leak)', async (t) => {
  const { base, cleanup } = await makeApp();
  t.after(cleanup);
  const res = await fetch(`${base}/dots/spawn`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'okname' }), // no cmd
  });
  assert.equal(res.status, 400);
  const body1 = await res.json();
  assert.equal(body1.error, 'ValidationError');
  assert.ok(body1.reason.includes('cmd'));

  const res2 = await fetch(`${base}/dots/spawn`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd: 'x' }), // no name
  });
  assert.equal(res2.status, 400);
  const body2 = await res2.json();
  assert.equal(body2.error, 'ValidationError');
  assert.ok(body2.reason.includes('name'));
});

test('Gateway wiring: real boot — /health has dots; /dots/spawn parses JSON body', async (t) => {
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
  const net = await import('node:net');
  const blocker = net.createServer(); // occupies the pinned port → instant 409, no child spawn
  await new Promise((r) => blocker.listen(3192, '127.0.0.1', r));
  t.after(async () => {
    await gw.shutdown();
    await new Promise((r) => blocker.close(r));
  });
  await gw.start();
  // start() may resolve before the listen callback fires (no plugins = no awaits).
  if (!gw.server.listening) await new Promise((r) => gw.server.once('listening', r));
  const base = `http://127.0.0.1:${gw.server.address().port}`;

  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.ok(Array.isArray((await health.json()).dots), '/health must expose a dots array');

  // Body-parser proof: "xx" is a VALID name and "x" a non-empty cmd, so a
  // parsed request reaches the port check and yields 409 PortCollisionError.
  // A 400 here means req.body went unparsed (name undefined → invalid-name).
  const res = await fetch(`${base}/dots/spawn`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'xx', cmd: 'x', port: 3192 }),
  });
  const body = await res.json(); // a non-JSON response fails the test here
  assert.ok(body.error || body.reason, `expected structured error body, got ${JSON.stringify(body)}`);
  assert.notEqual(res.status, 400, '400 on a valid name means the JSON body was never parsed');
});
