/**
 * Stdio MCP client: spawn the server, handshake, relay one call, and return
 * the JSON-RPC response for that call (id: 2) — never the id-1 initialize
 * reply, which fallback paths must not mistake for the result. One process
 * per call — stateless by design. Settles as soon as the call response
 * arrives; the close/error/timeout paths are fallbacks (server crash after
 * init / failed spawn / hung server). The fixed 500ms/200ms handshake delays
 * impose a ~0.7s floor per call (reference behavior, accepted).
 */

import { spawn } from 'node:child_process';

const SPAWN_TIMEOUT_MS = 15000;
const RESPONSE_TIMEOUT_MS = 8000;
const HANDSHAKE_DELAY_MS = 500;
const INIT_DELAY_MS = 200;

export async function callMCPServer(serverConfig, method, params = {}) {
  const proc = spawn(serverConfig.command, serverConfig.args, {
    env: { ...process.env, ...serverConfig.env },
  });

  const responses = [];
  let buf = Buffer.alloc(0);

  let resolveCall;
  let rejectCall;
  const done = new Promise((resolve, reject) => {
    resolveCall = resolve;
    rejectCall = reject;
  });
  // The async handshake below takes ~700ms before it returns `done`; until
  // then `done` has no consumer, so a spawn-error rejection would fire
  // unhandledRejection (node:test fails the test on that). This no-op catch
  // marks it handled — real consumers still get the rejection.
  done.catch(() => {});

  let settled = false;
  let timer;
  // Self-managed spawn timeout instead of spawn()'s `timeout` option: on a
  // failed spawn Node never emits 'exit', so the internal option timer stays
  // armed for the full 15s and pins the event loop (kept a test process alive
  // long after every call had settled).
  const spawnTimer = setTimeout(() => {
    proc.kill();
  }, SPAWN_TIMEOUT_MS);
  const settle = (fn, value) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    clearTimeout(spawnTimer);
    proc.kill();
    fn(value);
  };

  const callResponse = () => responses.find((r) => r.id === 2);

  const handleLine = (line) => {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      return; // ignore non-JSON stdout noise
    }
    responses.push(obj);
    if (obj.id === 2) settle(resolveCall, obj);
  };

  // UTF-8-safe line buffering: accumulate raw bytes and split on the 0x0A
  // byte so a multi-byte character straddling a chunk boundary can't corrupt
  // a line.
  proc.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    let idx;
    while ((idx = buf.indexOf(0x0a)) !== -1) {
      const line = buf.subarray(0, idx).toString();
      buf = buf.subarray(idx + 1);
      if (line.trim()) handleLine(line);
    }
  });

  proc.stdin.on('error', () => {
    // Backend died before/during handshake — the close/error handlers settle the call.
  });

  proc.on('error', (err) => {
    // Spawn failure (ENOENT etc.). On Windows no 'close' fires for these, so
    // settle here — same semantics as close — instead of waiting out the
    // response timeout.
    const call = callResponse();
    if (call) {
      settle(resolveCall, call);
    } else {
      settle(rejectCall, new Error(`No response to call (spawn failed: ${err.message})`));
    }
  });

  proc.on('close', () => {
    // Attached at spawn time (not post-handshake): a server that dies
    // instantly must settle the call now, not after the 8s timeout.
    if (buf.length) handleLine(buf.toString().trim());
    buf = Buffer.alloc(0);
    const call = callResponse();
    if (call) {
      settle(resolveCall, call);
    } else {
      settle(rejectCall, new Error('No response to call'));
    }
  });

  // MCP handshake
  proc.stdin.write(JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'mcp-bridge', version: '1.0.0' },
    },
  }) + '\n');

  await new Promise((r) => setTimeout(r, HANDSHAKE_DELAY_MS));

  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  await new Promise((r) => setTimeout(r, INIT_DELAY_MS));

  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }) + '\n');

  // If the spawn already errored, settle ran before this point; arming the
  // response timer anyway would leak an uncleared 8s event-loop handle.
  if (!settled) {
    timer = setTimeout(() => {
      settle(resolveCall, callResponse() || { error: 'timeout' });
    }, RESPONSE_TIMEOUT_MS);
  }

  return done;
}
