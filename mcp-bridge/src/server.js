#!/usr/bin/env node
/**
 * MCP Bridge HTTP server.
 * Exposes configured stdio MCP servers over REST:
 *   GET  /health
 *   GET  /:server/tools          -> tools/list
 *   POST /:server/call           -> tools/call  { tool, args }
 *   POST /:server/:tool          -> tools/call  (body = arguments)
 * A JSON-RPC error from the MCP server maps to HTTP 502; unknown servers 404.
 */

import express from 'express';
import { pathToFileURL } from 'node:url';

import { loadServerConfig } from './config.js';
import { callMCPServer } from './mcp-client.js';

export function createApp(servers = loadServerConfig()) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  app.get('/health', (req, res) => res.json({ status: 'ok', servers: Object.keys(servers) }));

  app.use('/:server', (req, res, next) => {
    if (!servers[req.params.server]) {
      return res.status(404).json({ error: `unknown server '${req.params.server}'` });
    }
    req.mcpServer = servers[req.params.server];
    next();
  });

  const call = async (req, res, tool, args) => {
    try {
      const result = await callMCPServer(req.mcpServer, 'tools/call', { name: tool, arguments: args });
      if (result.error) return res.status(502).json(result);
      return res.json(result);
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
  };

  app.get('/:server/tools', async (req, res) => {
    try {
      const result = await callMCPServer(req.mcpServer, 'tools/list');
      // callMCPServer resolves { error: 'timeout' } on a hung backend —
      // same mapping as the `call` helper, never a 200 with an error payload.
      if (result.error) return res.status(502).json(result);
      return res.json(result);
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  app.post('/:server/call', (req, res) => {
    if (!req.body.tool) return res.status(400).json({ error: "missing 'tool' in body" });
    return call(req, res, req.body.tool, req.body.args || {});
  });
  app.post('/:server/:tool', (req, res) => call(req, res, req.params.tool, req.body || {}));

  // Catch-all 404 — unmatched routes (e.g. GET on a POST-only route) return
  // JSON, never Express's HTML error page.
  app.use((req, res) => res.status(404).json({ error: 'not found' }));

  // JSON parse/size errors and unexpected failures — JSON, never HTML/stacks.
  app.use((err, req, res, next) => {
    res.status(err.status || 500).json({ error: err.message });
  });

  return app;
}

// Entry point (bin). Runs only when server.js is the direct entry — never
// under node --test, so tests never bind :5555. pathToFileURL keeps the
// comparison correct on Windows (import.meta.url is file:///E:/... there).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = parseInt(process.env.BRIDGE_PORT || '5555');
  const host = process.env.BRIDGE_HOST || '0.0.0.0';
  const servers = loadServerConfig();
  createApp(servers).listen(port, host, () => {
    console.log(`mcp-bridge running on port ${port} (servers: ${Object.keys(servers).join(', ') || 'none'})`);
  });
}
