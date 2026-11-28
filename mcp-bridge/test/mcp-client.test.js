/**
 * Tests for the stdio MCP client against the fake-mcp fixture.
 * Run: npm test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { callMCPServer } from '../src/mcp-client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(__dirname, 'fake-mcp.js');

const serverConfig = {
  command: 'node',
  args: [FAKE],
  env: {},
};

test('callMCPServer: tools/list returns the fake tool catalog', async () => {
  const res = await callMCPServer(serverConfig, 'tools/list');
  assert.equal(res.result.tools.length, 2);
  assert.equal(res.result.tools[0].name, 'echo');
});

test('callMCPServer: tools/call echoes arguments', async () => {
  const res = await callMCPServer(serverConfig, 'tools/call', { name: 'echo', arguments: { q: 'hi' } });
  assert.equal(res.result.content[0].text, 'echo:{"q":"hi"}');
});

test('callMCPServer: JSON-RPC error surfaces as .error', async () => {
  const res = await callMCPServer(serverConfig, 'tools/call', { name: 'boom', arguments: {} });
  assert.equal(res.error.message, 'fake failure');
});

test('callMCPServer: env is merged into the child process', async () => {
  // The fake server ignores env, but this proves spawning with extra env
  // does not break the handshake.
  const res = await callMCPServer({ ...serverConfig, env: { EXTRA: '1' } }, 'tools/list');
  assert.equal(res.result.tools.length, 2);
});

test('callMCPServer: resolves early on the response (no 8s floor)', async () => {
  // Regression guard: the 8s response timeout used to be the only resolution
  // path, putting an 8s floor on every call. The early-resolve on the id-2
  // response must fire well before that — 4000ms is a generous margin so
  // slow CI never flakes (handshake delays total ~700ms).
  const start = Date.now();
  const res = await callMCPServer(serverConfig, 'tools/list');
  const elapsed = Date.now() - start;
  assert.equal(res.result.tools.length, 2);
  assert.ok(elapsed < 4000, `expected fast resolve, took ${elapsed}ms`);
});

test('callMCPServer: nonexistent command rejects', async () => {
  // On Windows, spawn of a missing binary may emit 'error' without 'close',
  // so the call can either reject ('No response') or time out and resolve
  // with { error: 'timeout' }. Accept either.
  const start = Date.now();
  const res = await callMCPServer(
    { command: 'definitely-not-a-real-binary-xyz', args: [], env: {} },
    'tools/list',
  ).catch((err) => ({ error: err.message }));
  const elapsed = Date.now() - start;
  assert.ok(
    res.error === 'timeout' || /No response/i.test(res.error),
    `expected { error: 'timeout' } or a 'No response' rejection, got ${JSON.stringify(res)}`,
  );
  // Regression pin: with the error handler settling, a failed spawn rejects
  // promptly instead of stalling to the 8s timeout (generous CI margin).
  assert.ok(elapsed < 4000, `expected prompt failure, took ${elapsed}ms`);
});

test('callMCPServer: server crash after init rejects with call error (no initialize reply)', async () => {
  // Regression pin for two bugs: (a) fallback paths must not resolve the
  // id-1 initialize reply as if it were the call result, and (b) the close
  // listener must be attached before the handshake so a server that dies
  // instantly settles promptly instead of stalling to the 8s timeout.
  const start = Date.now();
  const res = await callMCPServer(
    { command: 'node', args: [FAKE], env: { FAKE_MCP_CRASH_AFTER_INIT: '1' } },
    'tools/list',
  ).catch((err) => ({ error: err.message }));
  const elapsed = Date.now() - start;
  assert.match(res.error, /No response to call/);
  assert.ok(elapsed < 4000, `expected prompt failure, took ${elapsed}ms`);
});
