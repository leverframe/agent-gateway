/**
 * Stdio MCP client: spawn the server, handshake, relay one call, return the
 * JSON-RPC response. One process per call — stateless by design.
 * Resolves as soon as the response (id: 2) arrives; the close and timeout
 * paths are fallbacks (server crash after init / hung server).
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
  let buffer = '';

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

  proc.stdout.on('data', (data) => {
    buffer += data.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop(); // trailing partial line stays buffered
    for (const line of lines) {
      if (line.trim()) handleLine(line);
    }
  });

  proc.on('error', (err) => {
    // Spawn failure (ENOENT etc.). On Windows no 'close' fires for these, so
    // settle here — same semantics as close — instead of waiting out the
    // response timeout.
    if (responses.length > 0) {
      settle(resolveCall, responses[responses.length - 1]);
    } else {
      settle(rejectCall, new Error(`No response (spawn failed: ${err.message})`));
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
      settle(
        resolveCall,
        responses.length > 0 ? responses[responses.length - 1] : { error: 'timeout' },
      );
    }, RESPONSE_TIMEOUT_MS);
  }

  proc.on('close', () => {
    if (buffer.trim()) handleLine(buffer); // flush any trailing remainder
    buffer = '';
    if (responses.length > 0) {
      settle(resolveCall, responses[responses.length - 1]);
    } else {
      settle(rejectCall, new Error('No response'));
    }
  });

  return done;
}
