/**
 * Stdio MCP client: spawn the server, handshake, relay one call, return the
 * last JSON-RPC response. One process per call — stateless by design.
 */

import { spawn } from 'node:child_process';

const SPAWN_TIMEOUT_MS = 15000;
const RESPONSE_TIMEOUT_MS = 8000;
const HANDSHAKE_DELAY_MS = 500;
const INIT_DELAY_MS = 200;

export async function callMCPServer(serverConfig, method, params = {}) {
  const proc = spawn(serverConfig.command, serverConfig.args, {
    env: { ...process.env, ...serverConfig.env },
    timeout: SPAWN_TIMEOUT_MS,
  });

  const responses = [];

  proc.stdout.on('data', (data) => {
    const lines = data.toString().split('\n').filter((line) => line.trim());
    for (const line of lines) {
      try {
        responses.push(JSON.parse(line));
      } catch {
        // ignore non-JSON stdout noise
      }
    }
  });

  proc.on('error', () => {
    // spawn failure (ENOENT etc.) — the close handler rejects below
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

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      proc.kill();
      resolve(responses.length > 0 ? responses[responses.length - 1] : { error: 'timeout' });
    }, RESPONSE_TIMEOUT_MS);

    proc.on('close', () => {
      clearTimeout(timer);
      if (responses.length > 0) {
        resolve(responses[responses.length - 1]);
      } else {
        reject(new Error('No response'));
      }
    });
  });
}
