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

/** Poll a store-derived value until the predicate holds (or deadline; caller asserts). */
async function waitFor(getter, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = getter();
    if (predicate(v)) return v;
    if (Date.now() > deadline) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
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

test('exit → backoff restart, restarts increments, state returns to running', skipWin, async () => {
  const tmp = tmpEnv();
  const flappy = `node -e "const h=require('http');const s=h.createServer((q,r)=>r.end(JSON.stringify({ok:true})));s.listen(3176,'127.0.0.1');setTimeout(()=>process.exit(1),400)"`;
  const { sup } = makeSup(tmp, { spawnTimeoutMs: 6000, backoffBaseMs: 50 });
  const dot = await sup.spawn({ name: 'flappy', cmd: flappy, port: 3176 });
  assert.equal(dot.state, 'running');
  const after = await waitFor(() => sup.store.get('flappy'),
    (d) => d.restarts >= 1 && d.state === 'running', 10000);
  assert.ok(after.restarts >= 1, `expected restarts>=1, got ${after.restarts}`);
  assert.equal(after.state, 'running');
  await sup.kill('flappy');
});

test('crash-loop breaker: rapid crashes → crashed, no more restarts, alert fired', skipWin, async () => {
  const tmp = tmpEnv();
  const webhooks = [];
  const { sup } = makeSup(tmp, {
    spawnTimeoutMs: 6000, backoffBaseMs: 20, crashLoopWindowMs: 20000, crashLoopMax: 3,
    webhookUrl: 'http://127.0.0.1:39999/hook',
  });
  sup._sendAlert = async (msg) => webhooks.push(msg); // inject transport
  const poison = `node -e "const h=require('http');const s=h.createServer((q,r)=>r.end(JSON.stringify({ok:true})));s.listen(3177,'127.0.0.1');setTimeout(()=>process.exit(2),250)"`;
  const spawned = await sup.spawn({ name: 'poison', cmd: poison, port: 3177 });
  assert.equal(spawned.state, 'running');
  const dot = await waitFor(() => sup.store.get('poison'),
    (d) => d.state === 'crashed', 15000);
  assert.equal(dot.state, 'crashed');
  assert.ok(webhooks.length >= 1);
  assert.ok(webhooks[0].includes('poison'));
});

test('kill: SIGTERM removes entry, port freed, unknown name rejected', skipWin, async () => {
  const tmp = tmpEnv();
  const { sup } = makeSup(tmp);
  const dot = await sup.spawn({ name: 'victim', cmd: HEALTHY_CMD(3178), port: 3178 });
  assert.equal(dot.state, 'running');

  await sup.kill('victim');
  assert.equal(sup.store.get('victim'), null);
  const { isPortFree } = await import('../../src/dot/store.js');
  assert.equal(await isPortFree(3178), true);

  await assert.rejects(() => sup.kill('ghost'), UnknownDotError);
});

test('kill: child ignoring SIGTERM gets SIGKILL after grace', skipWin, async () => {
  const tmp = tmpEnv();
  const stubborn = `node -e "process.on('SIGTERM',()=>{});const h=require('http');h.createServer((q,s)=>s.end(JSON.stringify({ok:true}))).listen(3179,'127.0.0.1')"`;
  const { sup } = makeSup(tmp);
  await sup.spawn({ name: 'stubborn', cmd: stubborn, port: 3179 });
  const start = Date.now();
  await sup.kill('stubborn');
  assert.ok(Date.now() - start >= 4500, 'expected to wait out the 5s grace');
  const { isPortFree } = await import('../../src/dot/store.js');
  assert.equal(await isPortFree(3179), true);
});

test('boot adopt: live pid + healthy port on record → adopted, no respawn', skipWin, async (t) => {
  const tmp = tmpEnv();
  const cp = await import('node:child_process');
  const standalone = `node -e "const h=require('http');h.createServer((q,s)=>s.end(JSON.stringify({status:'ok',ok:true}))).listen(3181,'127.0.0.1')"`;
  const child = cp.spawn(standalone, { shell: true, detached: true });
  // Group kill in teardown: shell:true means child.kill only stops the shell.
  t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } });
  await new Promise((r) => setTimeout(r, 600)); // let it bind

  const store = new DotStore(tmp.statePath).load();
  store.data.dots.push({
    id: 'dace01', name: 'orphan', state: 'running',
    cmd: standalone, cwd: tmp.dir, port: 3181, host: '127.0.0.1',
    pid: child.pid, createdAt: new Date().toISOString(), startedAt: new Date(Date.now() - 60000).toISOString(),
    restarts: 0, lastExit: null, crashTimes: [], logFile: path.join(tmp.logsDir, 'dace01-orphan.log'),
  });
  store.save();

  const sup = new DotSupervisor(store, { logsDir: tmp.logsDir, spawnTimeoutMs: 3000 });
  await sup.boot();
  const dot = store.get('orphan');
  assert.equal(dot.state, 'running');
  assert.equal(dot.pid, child.pid); // adopted in place, not respawned
  await sup.kill('orphan');
});

test('boot stale-pid: pid alive but port dead → killed + respawned', skipWin, async (t) => {
  const tmp = tmpEnv();
  const cp = await import('node:child_process');
  const sleeper = cp.spawn('node -e "setTimeout(()=>{},60000)"', { shell: true, detached: true });
  t.after(() => { try { process.kill(-sleeper.pid, 'SIGKILL'); } catch { try { sleeper.kill('SIGKILL'); } catch { /* gone */ } } });
  const store = new DotStore(tmp.statePath).load();
  store.data.dots.push({
    id: 'dace02', name: 'stale', state: 'running',
    cmd: HEALTHY_CMD(3182), cwd: tmp.dir, port: 3182, host: '127.0.0.1',
    pid: sleeper.pid, createdAt: new Date().toISOString(), startedAt: new Date().toISOString(),
    restarts: 0, lastExit: null, crashTimes: [], logFile: path.join(tmp.logsDir, 'dace02-stale.log'),
  });
  store.save();
  const sup = new DotSupervisor(store, { logsDir: tmp.logsDir, spawnTimeoutMs: 3000 });
  await sup.boot();
  const dot = store.get('stale');
  assert.equal(dot.state, 'running');
  assert.notEqual(dot.pid, sleeper.pid); // fresh child
  await sup.kill('stale');
});

test('boot foreign-squatter: pid dead, port held by stranger → no kill, dot crashed, alert', skipWin, async (t) => {
  const tmp = tmpEnv();
  const stranger = http.createServer().listen(3183, '127.0.0.1');
  t.after(() => stranger.close());
  const store = new DotStore(tmp.statePath).load();
  store.data.dots.push({
    id: 'dace03', name: 'squat', state: 'running',
    cmd: HEALTHY_CMD(3183), cwd: tmp.dir, port: 3183, host: '127.0.0.1',
    pid: 999999, createdAt: new Date().toISOString(), startedAt: new Date().toISOString(),
    restarts: 0, lastExit: null, crashTimes: [], logFile: path.join(tmp.logsDir, 'dace03-squat.log'),
  });
  store.save();
  const alerts = [];
  const sup = new DotSupervisor(store, { logsDir: tmp.logsDir, spawnTimeoutMs: 3000 });
  sup._sendAlert = async (m) => alerts.push(m);
  await sup.boot();
  const dot = store.get('squat');
  assert.equal(dot.state, 'crashed'); // parked, never auto-respawned into a stranger
  assert.ok(alerts.length >= 1);
});

test('stopAll: SIGTERMs every running dot and persists state for next boot', skipWin, async () => {
  const tmp = tmpEnv();
  const { sup, store } = makeSup(tmp);
  await sup.spawn({ name: 'one', cmd: HEALTHY_CMD(3193), port: 3193 });
  await sup.spawn({ name: 'two', cmd: HEALTHY_CMD(3194), port: 3194 });
  await sup.stopAll();
  assert.equal(store.get('one').state, 'running'); // kept for boot revive
  assert.equal(store.get('two').state, 'running');
  const { isPortFree } = await import('../../src/dot/store.js');
  assert.equal(await isPortFree(3193), true);
  assert.equal(await isPortFree(3194), true);
});

test('boot adopt: kill(name) stops the adopted process and frees the port', skipWin, async (t) => {
  const tmp = tmpEnv();
  const cp = await import('node:child_process');
  const standalone = `node -e "const h=require('http');h.createServer((q,s)=>s.end(JSON.stringify({status:'ok',ok:true}))).listen(3184,'127.0.0.1')"`;
  const child = cp.spawn(standalone, { shell: true, detached: true });
  t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } });
  await new Promise((r) => setTimeout(r, 600)); // let it bind

  const store = new DotStore(tmp.statePath).load();
  store.data.dots.push({
    id: 'dace04', name: 'adoptkill', state: 'running',
    cmd: standalone, cwd: tmp.dir, port: 3184, host: '127.0.0.1',
    pid: child.pid, createdAt: new Date().toISOString(), startedAt: new Date(Date.now() - 60000).toISOString(),
    restarts: 0, lastExit: null, crashTimes: [], logFile: path.join(tmp.logsDir, 'dace04-adoptkill.log'),
  });
  store.save();

  const sup = new DotSupervisor(store, { logsDir: tmp.logsDir, spawnTimeoutMs: 3000 });
  await sup.boot();
  assert.equal(store.get('adoptkill').state, 'running');

  const res = await sup.kill('adoptkill');
  assert.equal(res.name, 'adoptkill');
  const { isPortFree } = await import('../../src/dot/store.js');
  let freed = false;
  for (let i = 0; i < 20 && !freed; i++) {
    freed = await isPortFree(3184);
    if (!freed) await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(freed, true); // adopted pid actually stopped, not just untracked
});

test('spawn: full env kept in memory, only filtered env persisted', skipWin, async () => {
  const tmp = tmpEnv();
  const { store, sup } = makeSup(tmp, { spawnTimeoutMs: 800 });
  await assert.rejects(
    () => sup.spawn({ name: 'envy', cmd: SILENT_CMD, port: 3185, env: { MY_API_KEY: 'x', PLAIN: 'y' } }),
    SpawnTimeoutError
  );
  assert.equal(sup.envs.get('envy').MY_API_KEY, 'x'); // full env lives in memory
  assert.equal(sup.envs.get('envy').PLAIN, 'y');
  assert.equal(store.get('envy').env.MY_API_KEY, undefined); // secret never hits disk
  assert.equal(store.get('envy').env.PLAIN, 'y');
  await sup.kill('envy');
  assert.equal(sup.envs.has('envy'), false);
});

test('spawn reclaim: crashed name reuses id + logFile, preserves old log', skipWin, async () => {
  const tmp = tmpEnv();
  const { store, sup } = makeSup(tmp, { spawnTimeoutMs: 800 });
  await assert.rejects(
    () => sup.spawn({ name: 'rec', cmd: SILENT_CMD, port: 3195 }),
    SpawnTimeoutError
  );
  const crashed = store.get('rec');
  assert.equal(crashed.state, 'crashed');
  const oldId = crashed.id;
  const oldLogFile = crashed.logFile;
  const oldLog = fs.readFileSync(oldLogFile, 'utf8');
  assert.ok(oldLog.includes('spawn'));

  const again = await sup.spawn({ name: 'rec', cmd: HEALTHY_CMD(3195), port: 3195 });
  assert.equal(again.state, 'running');
  assert.equal(again.id, oldId);          // id reused per spec §6
  assert.equal(again.logFile, oldLogFile); // log file reused
  const newLog = fs.readFileSync(oldLogFile, 'utf8');
  assert.ok(newLog.startsWith(oldLog), 'old log preserved (append, not truncate)');
  await sup.kill('rec');
});

test('spawn: live (running) name still hard-conflicts', skipWin, async () => {
  const tmp = tmpEnv();
  const { sup } = makeSup(tmp);
  await sup.spawn({ name: 'live', cmd: HEALTHY_CMD(3196), port: 3196 });
  await assert.rejects(() => sup.spawn({ name: 'live', cmd: HEALTHY_CMD(3196), port: 3196 }),
    (e) => e.name === 'NameConflictError');
  await sup.kill('live');
});

test('spawn reclaim: crashTimes cleared so breaker starts fresh', skipWin, async () => {
  const tmp = tmpEnv();
  const webhooks = [];
  const { store, sup } = makeSup(tmp, {
    spawnTimeoutMs: 6000, backoffBaseMs: 20, crashLoopWindowMs: 20000, crashLoopMax: 3,
    webhookUrl: 'http://127.0.0.1:39999/hook',
  });
  sup._sendAlert = async (msg) => webhooks.push(msg);
  const poison = `node -e "const h=require('http');const s=h.createServer((q,r)=>r.end(JSON.stringify({ok:true})));s.listen(3197,'127.0.0.1');setTimeout(()=>process.exit(2),250)"`;
  await sup.spawn({ name: 'loopy', cmd: poison, port: 3197 });
  const tripped = await waitFor(() => store.get('loopy'), (d) => d.state === 'crashed', 15000);
  assert.equal(tripped.state, 'crashed');
  assert.ok(tripped.crashTimes.length >= 1);

  const fresh = await sup.spawn({ name: 'loopy', cmd: HEALTHY_CMD(3197), port: 3197 });
  assert.equal(fresh.state, 'running');
  assert.deepEqual(store.get('loopy').crashTimes, []); // breaker starts fresh
  assert.equal(store.get('loopy').restarts, 0);
  await sup.kill('loopy');
});

test('log truncate: output past logMaxBytes truncates and stays bounded', skipWin, async () => {
  const tmp = tmpEnv();
  const noisy = `node -e "setInterval(()=>console.log('y'.repeat(500)),30)"`;
  const { sup } = makeSup(tmp, { spawnTimeoutMs: 1500, logMaxBytes: 2000 });
  await assert.rejects(() => sup.spawn({ name: 'noisy', cmd: noisy, port: 3198 }), SpawnTimeoutError);
  const dot = sup.store.get('noisy');
  const read = () => { try { return fs.readFileSync(dot.logFile, 'utf8'); } catch { return ''; } };
  const marked = await waitFor(() => read(), (s) => s.includes('[log truncated at 2000 bytes]'), 5000);
  assert.ok(marked.includes('[log truncated at 2000 bytes]'));
  assert.ok(fs.statSync(dot.logFile).size < 2000 + 1500, 'file stays bounded after truncate');
  await sup.kill('noisy');
});

test('spawn: concurrent spawn on the same name is rejected with the race guard', skipWin, async () => {
  const tmp = tmpEnv();
  const { sup } = makeSup(tmp);
  const p1 = sup.spawn({ name: 'racy', cmd: HEALTHY_CMD(3190), port: 3190 });
  const p2 = sup.spawn({ name: 'racy', cmd: HEALTHY_CMD(3191), port: 3191 });
  const results = await Promise.allSettled([p1, p2]); // wait out BOTH spawns before cleanup
  const rejected = results.find((r) => r.status === 'rejected');
  assert.ok(rejected, 'expected one of the concurrent spawns to reject');
  assert.equal(rejected.reason.name, 'NameConflictError');
  assert.ok(rejected.reason.message.includes('spawn in progress'), rejected.reason.message);
  await sup.kill('racy'); // first spawn completed and is killable
});
