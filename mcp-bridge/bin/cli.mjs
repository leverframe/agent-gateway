#!/usr/bin/env node
/**
 * mcp-bridge CLI shim (the npm bin entry).
 * Deliberately .mjs: npm spawns package bins as CJS when the consumer tree
 * is CJS, so the extension — not the "type" field — keeps this ESM everywhere.
 *
 * Flags:
 *   --help / -h          usage
 *   --version / -v       package version
 *   --port <n>           bind port (env BRIDGE_PORT, default 5555)
 *   --host <h>           bind host (env BRIDGE_HOST, default 0.0.0.0)
 *   --config <path>      servers JSON file; wins over ambient SERVERS_JSON
 *
 * No servers.json anywhere -> starts anyway, serving /health only.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadServerConfig } from '../src/config.js';
import { createApp } from '../src/server.js';

const pkg = createRequire(import.meta.url)(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'));

const usage = `@leverframe/mcp-bridge ${pkg.version} — any stdio MCP server over plain REST

Usage: npx @leverframe/mcp-bridge [flags]

Flags:
  --port <n>       bind port (env BRIDGE_PORT; default 5555)
  --host <h>       bind host (env BRIDGE_HOST; default 0.0.0.0)
  --config <path>  servers JSON file (wins over SERVERS_JSON env)
  --help / -h      this text
  --version / -v   print version

Server config: a servers.json in the working directory, SERVERS_JSON env
(inline JSON), or --config <path>. Example:

  cp servers.example.json servers.json   # then edit commands/keys

Health check: curl http://localhost:5555/health`;

function fail(msg) {
  console.error(msg);
  console.error('Run with --help for usage.');
  process.exit(1);
}

const argv = process.argv.slice(2);
const flags = { port: undefined, host: undefined, config: undefined };

for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  switch (arg) {
    case '--help':
    case '-h':
      console.log(usage);
      process.exit(0);
      break;
    case '--version':
    case '-v':
      console.log(`@leverframe/mcp-bridge ${pkg.version}`);
      process.exit(0);
      break;
    case '--port':
    case '--host':
    case '--config': {
      const value = argv[++i];
      if (value === undefined) fail(`${arg} requires a value`);
      if (arg === '--port') {
        const port = Number(value);
        if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`--port must be an integer 0-65535, got '${value}'`);
        flags.port = String(port);
      } else if (arg === '--host') {
        flags.host = value;
      } else {
        flags.config = value;
      }
      break;
    }
    default:
      fail(`unknown argument '${arg}'`);
  }
}

if (flags.port !== undefined) process.env.BRIDGE_PORT = flags.port;
if (flags.host !== undefined) process.env.BRIDGE_HOST = flags.host;

if (flags.config !== undefined) {
  // Explicit flag beats ambient SERVERS_JSON — CLI predictability over
  // library precedence.
  let raw;
  try {
    raw = fs.readFileSync(flags.config, 'utf8');
  } catch (err) {
    fail(`--config: cannot read '${flags.config}' (${err.message})`);
  }
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      fail(`--config: '${flags.config}' is not a server map`);
    }
    process.env.SERVERS_JSON = raw;
  } catch {
    fail(`--config: '${flags.config}' is not valid JSON`);
  }
}

if (!flags.config && !process.env.SERVERS_JSON && !fs.existsSync('servers.json')) {
  console.error('no servers.json found — serving /health only; see docs to register servers');
}

const port = parseInt(process.env.BRIDGE_PORT || '5555', 10);
const host = process.env.BRIDGE_HOST || '0.0.0.0';
const servers = loadServerConfig();
const server = createApp(servers).listen(port, host, () => {
  const bound = server.address() ? server.address().port : port;
  console.log(`mcp-bridge running on port ${bound} (servers: ${Object.keys(servers).join(', ') || 'none'})`);
});
