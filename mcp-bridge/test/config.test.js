/**
 * Tests for bridge server-config loading (env/file) and $VAR interpolation.
 * Run: npm test
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { loadServerConfig, interpolateEnv } from '../src/config.js';

beforeEach(() => {
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-bridge-config-')));
});

afterEach(() => {
  delete process.env.SERVERS_JSON;
  delete process.env.SECRET_TOKEN;
});

test('interpolateEnv: $NAME reads from process.env', () => {
  process.env.SECRET_TOKEN = 'abc123';
  assert.deepEqual(
    interpolateEnv({ TOKEN: '$SECRET_TOKEN', PLAIN: 'x' }),
    { TOKEN: 'abc123', PLAIN: 'x' },
  );
});

test('interpolateEnv: ${NAME} form also works; missing var -> undefined key', () => {
  process.env.SECRET_TOKEN = 'zzz';
  const out = interpolateEnv({ A: '${SECRET_TOKEN}', B: '${MISSING_VAR}' });
  assert.equal(out.A, 'zzz');
  assert.ok(!('B' in out));
});

test('loadServerConfig: SERVERS_JSON env wins over file', () => {
  process.env.SERVERS_JSON = '{"envsrv":{"command":"node","args":["x.js"]}}';
  fs.writeFileSync('servers.json', '{"filesrv":{"command":"node","args":["y.js"]}}');
  const cfg = loadServerConfig();
  assert.ok(cfg.envsrv && !cfg.filesrv);
});

test('loadServerConfig: falls back to servers.json file', () => {
  fs.writeFileSync('servers.json', '{"filesrv":{"command":"node","args":["y.js"]}}');
  assert.equal(loadServerConfig().filesrv.command, 'node');
});

test('loadServerConfig: empty object when neither present', () => {
  assert.deepEqual(loadServerConfig(), {});
});

test('loadServerConfig: interpolates env through to each server entry', () => {
  process.env.SECRET_TOKEN = 'abc123';
  process.env.SERVERS_JSON = '{"srv":{"command":"node","env":{"K":"$SECRET_TOKEN"}}}';
  const cfg = loadServerConfig();
  assert.equal(cfg.srv.env.K, 'abc123');
});

test('loadServerConfig: non-object server entry passed through unchanged', () => {
  process.env.SERVERS_JSON = '{"srv":"node x.js"}';
  const cfg = loadServerConfig();
  assert.equal(cfg.srv, 'node x.js');
});

test('loadServerConfig: invalid SERVERS_JSON falls back to file', () => {
  process.env.SERVERS_JSON = 'not json';
  fs.writeFileSync('servers.json', '{"filesrv":{"command":"node","args":["y.js"]}}');
  assert.equal(loadServerConfig().filesrv.command, 'node');
});

test('loadServerConfig: SERVERS_JSON=null (not a map) falls back to file', () => {
  process.env.SERVERS_JSON = 'null';
  fs.writeFileSync('servers.json', '{"filesrv":{"command":"node","args":["y.js"]}}');
  assert.equal(loadServerConfig().filesrv.command, 'node');
});

test('loadServerConfig: servers.json containing null (not a map) -> {}', () => {
  fs.writeFileSync('servers.json', 'null');
  assert.deepEqual(loadServerConfig(), {});
});
