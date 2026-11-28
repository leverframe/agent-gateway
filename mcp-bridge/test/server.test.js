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
