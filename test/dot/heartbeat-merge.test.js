/** Run: node --test test/dot/heartbeat-merge.test.js */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildAgentStatus, mergeDots } from '../../src/heartbeat/monitor.js';

function tmpDotsFile(dots) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-merge-'));
  const p = path.join(dir, 'dots.json');
  fs.writeFileSync(p, JSON.stringify({ version: 1, dots }));
  return p;
}

test('mergeDots adds dot entries without clobbering static agents', () => {
  const agentStatus = new Map([
    ['peggy', { name: 'peggy', host: '10.0.0.1', port: 18800, status: 'ok' }],
  ]);
  const p = tmpDotsFile([
    { name: 'fran', host: '127.0.0.1', port: 3123, id: 'd00001', restarts: 2, state: 'running' },
    { name: 'peggy', host: '127.0.0.1', port: 3199, state: 'running' },
  ]);
  mergeDots(agentStatus, p);
  const fran = agentStatus.get('fran');
  assert.equal(fran.port, 3123);
  assert.deepEqual(fran.dot, { id: 'd00001', restarts: 2 });
  assert.equal(agentStatus.get('peggy').host, '10.0.0.1'); // static wins

  const before = agentStatus.get('fran');
  mergeDots(agentStatus, p); // unchanged mtime → no re-read churn
  assert.equal(agentStatus.get('fran'), before);
});

test('mergeDots updates host/port when a dot respawns on a new port', (t) => {
  const agentStatus = new Map();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-merge2-'));
  const p = path.join(dir, 'dots.json');
  fs.writeFileSync(p, JSON.stringify({ version: 1,
    dots: [{ name: 'fran', host: '127.0.0.1', port: 3123, state: 'running', id: 'd1', restarts: 0 }] }));
  mergeDots(agentStatus, p);
  // Force a distinct mtime (Windows mtime granularity): sleep 15ms then rewrite
  const until = Date.now() + 15;
  while (Date.now() < until) {}
  fs.writeFileSync(p, JSON.stringify({ version: 1,
    dots: [{ name: 'fran', host: '127.0.0.1', port: 3155, state: 'running', id: 'd1', restarts: 1 }] }));
  mergeDots(agentStatus, p);
  assert.equal(agentStatus.get('fran').port, 3155);
  assert.equal(agentStatus.get('fran').dot.restarts, 1);
});

test('mergeDots skips stopped/crashed entries', () => {
  const agentStatus = new Map();
  const p = tmpDotsFile([{ name: 'dead', host: '127.0.0.1', port: 3124, state: 'crashed', id: 'd2', restarts: 0 }]);
  mergeDots(agentStatus, p);
  assert.equal(agentStatus.has('dead'), false);
});

test('buildAgentStatus seeds the base map shape', () => {
  const m = buildAgentStatus([{ name: 'a', host: 'h', port: 1 }]);
  assert.equal(m.get('a').status, 'unknown');
  assert.equal(m.get('a').consecutiveFails, 0);
});
