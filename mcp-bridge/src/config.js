/**
 * MCP Bridge configuration.
 * Server definitions come from SERVERS_JSON (inline JSON, Docker-friendly)
 * or servers.json (file). Secret env values interpolate from process.env:
 *   { "LINEAR_API_KEY": "$LINEAR_API_KEY" }
 * Literal values pass through unchanged. Missing vars are dropped.
 */

import fs from 'node:fs';

export function interpolateEnv(env = {}) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    const match = typeof value === 'string' && value.match(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/);
    if (match) {
      const fromProcess = process.env[match[1]];
      if (fromProcess !== undefined) out[key] = fromProcess;
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function loadServerConfig() {
  const raw = process.env.SERVERS_JSON;
  let parsed = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      console.warn(`[mcp-bridge] SERVERS_JSON is not valid JSON (${err.message}); falling back to servers.json`);
    }
  }
  if (!parsed) {
    try {
      parsed = JSON.parse(fs.readFileSync('servers.json', 'utf8'));
    } catch {
      parsed = {};
    }
  }
  for (const [name, cfg] of Object.entries(parsed)) {
    cfg.env = interpolateEnv(cfg.env);
  }
  return parsed;
}
