# mcp-bridge

[![npm version](https://img.shields.io/npm/v/@leverframe/mcp-bridge?style=flat-square&labelColor=111213)](https://www.npmjs.com/package/@leverframe/mcp-bridge)
[![license](https://img.shields.io/badge/license-BUSL--1.1-FFB000?style=flat-square&labelColor=111213)](https://github.com/leverframe/agent-gateway/blob/master/LICENSE)

Consume stdio MCP servers over plain REST. One command, no VPN, no client SDK.

**Problem:** Agent platforms that expose tools (MCP **servers**) often can't _consume_ tools (they're not MCP **clients**). Your agent can serve tools to Claude Desktop but can't call Linear's or GitHub's MCP servers itself.

**Solution:** this bridge. It wraps any stdio MCP server and exposes its tools as ordinary HTTP endpoints — so any HTTP-capable agent can call them.

<img src="https://raw.githubusercontent.com/leverframe/agent-gateway/master/assets/terminal-demo.gif" width="820" alt="install, point servers.json at any stdio MCP server, call tools over REST">

## Quick Start

```bash
npm install
cp servers.example.json servers.json   # edit; set LINEAR_API_KEY / GITHUB_TOKEN in your env
npm start                              # :5555

curl http://localhost:5555/health
curl http://localhost:5555/linear/tools | jq '.result.tools[].name'
curl -X POST http://localhost:5555/linear/search_issues \
  -H 'Content-Type: application/json' -d '{"query": "test", "limit": 5}'
```

## Adding a server

Any stdio MCP server works. Add an entry to `servers.json`:

```json
{
  "myserver": {
    "command": "npx",
    "args": ["some-mcp-package", "stdio"],
    "env": { "API_KEY": "$MY_API_KEY" }
  }
}
```

The name becomes the URL prefix (`/myserver/...`). Env values of the form `$NAME` / `${NAME}` are read from the bridge's process env at startup; literals pass through.

Notes:

- `npx` in `command` works as-is on Linux/Docker (the deployment target). On Windows, spawn needs the `.cmd` form (`npx.cmd`) or `shell: true` semantics — the bridge spawns without a shell, so prefer Linux for real use.
- Avoid server names `health`, `call`, or `tools` — they collide with reserved routes.
- Each tool call spawns the configured server, does the MCP handshake (fixed ~0.7s overhead per call), and exits. Stateless by design — simple, no pools to leak, but not the choice for high-RPS use.

## HTTP API

| Route                 | Meaning                                              |
| --------------------- | ---------------------------------------------------- |
| `GET /health`         | liveness + configured server names                   |
| `GET /:server/tools`  | the server's tool catalog (`tools/list`)             |
| `POST /:server/call`  | call a tool — body `{"tool": "name", "args": {...}}` |
| `POST /:server/:tool` | shorthand — body IS the arguments                    |

Error semantics (all JSON, never HTML):

- Unknown server → `404 {error}`
- Backend JSON-RPC error, spawn failure, or call timeout (8s) → `502 {error}`
- Malformed or oversized JSON body (default limit 100kb) → `400` / `413 {error}`

## Config reference

- `SERVERS_JSON` — inline JSON config (wins over the file; Docker-friendly)
- `servers.json` — file config (same shape as `servers.example.json`)
- `BRIDGE_PORT` — listen port (default 5555)
- `BRIDGE_HOST` — bind address (default `0.0.0.0`; set `127.0.0.1` for loopback-only deployments)

## Running persistently (Linux)

`~/.config/systemd/user/mcp-bridge.service`:

```ini
[Unit]
Description=MCP Bridge
After=network.target

[Service]
Type=simple
WorkingDirectory=%h/path/to/agent-gateway/mcp-bridge
ExecStart=/usr/bin/node src/server.js
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
```

`systemctl --user enable --now mcp-bridge`. Keep the port private (bind a firewall to trusted CIDRs only — the API has no auth of its own).

## Docs lineage

Full architecture, API detail, and troubleshooting live in the parent repo: [Architecture](https://github.com/leverframe/agent-gateway/blob/master/MCP-BRIDGE-ARCHITECTURE.md), [API reference](https://github.com/leverframe/agent-gateway/blob/master/MCP-BRIDGE-API.md), [Troubleshooting](https://github.com/leverframe/agent-gateway/blob/master/MCP-BRIDGE-TROUBLESHOOTING.md). This package replaces the copy-paste reference server that used to live in the [deployment guide](https://github.com/leverframe/agent-gateway/blob/master/MCP-BRIDGE-DEPLOY.md).
