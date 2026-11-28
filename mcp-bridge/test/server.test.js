/**
 * Tests for the HTTP surface: /health, /:server/tools, /:server/call,
 * /:server/:tool, unknown-server 404. Boots on an ephemeral port with
 * fake-mcp.js as the configured backend.
 * Run: npm test
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp } from '../src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(__dirname, 'fake-mcp.js');

const app = createApp({
  fake: { command: 'node', args: [FAKE], env: {} },
});
const server = app.listen(0);
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;

test('GET /health returns ok', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
});

test('GET /health does not leak x-powered-by', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('GET /:server/tools lists tools', async () => {
  const res = await fetch(`${base}/fake/tools`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result.tools.length, 2);
});

test('POST /:server/call routes by body.tool', async () => {
  const res = await fetch(`${base}/fake/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool: 'echo', args: { q: 1 } }),
  });
  const body = await res.json();
  assert.equal(body.result.content[0].text, 'echo:{"q":1}');
});

test('POST /:server/call without tool returns 400', async () => {
  const res = await fetch(`${base}/fake/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, "missing 'tool' in body");
});

test('GET on a POST-only route returns JSON 404, not HTML', async () => {
  const res = await fetch(`${base}/fake/call`);
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const body = await res.json();
  assert.equal(body.error, 'not found');
});

test('POST /:server/:tool shorthand treats body as arguments', async () => {
  const res = await fetch(`${base}/fake/echo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: 2 }),
  });
  const body = await res.json();
  assert.equal(body.result.content[0].text, 'echo:{"q":2}');
});

test('Unknown server returns 404', async () => {
  const res = await fetch(`${base}/nosuch/tools`);
  assert.equal(res.status, 404);
});

test('Tool failure returns 502 with the JSON-RPC error', async () => {
  const res = await fetch(`${base}/fake/boom`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.error.message, 'fake failure');
});

test('Malformed JSON body returns 400 JSON, not an HTML stack page', async () => {
  const res = await fetch(`${base}/fake/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{oops',
  });
  assert.equal(res.status, 400);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const body = await res.json();
  assert.ok(body.error);
});

test('Backend that dies before the call settles returns 502 from tools', async () => {
  // Deterministic stand-in for a hung backend: FAKE_MCP_CRASH_AFTER_INIT=1
  // makes the fake die right after initialize, so the client settles via its
  // close-fallback ('No response to call') instead of the 8s timeout — the
  // same error branch through the tools route, without a slow test.
  const app2 = createApp({
    fake: { command: 'node', args: [FAKE], env: { FAKE_MCP_CRASH_AFTER_INIT: '1' } },
  });
  const server2 = app2.listen(0);
  after(() => server2.close());
  const base2 = `http://127.0.0.1:${server2.address().port}`;

  const res = await fetch(`${base2}/fake/tools`);
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.ok(body.error);
});
