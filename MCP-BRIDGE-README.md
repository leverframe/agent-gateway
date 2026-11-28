# MCP Bridge for OpenClaw Agents

**Status:** Reference implementation + full deployment docs
**Version:** 4.0
**Deployable:** Anywhere — redeploy on any Linux host via the [Deployment Guide](./MCP-BRIDGE-DEPLOY.md)

The bridge is not tied to any particular machine: it is a small Node.js service — see [`mcp-bridge/`](./mcp-bridge/) — that you can stand up on any Linux host reachable from your agents. A previous production deployment ran on a host that has since been retired; the reference code and docs here are the current source of truth for redeploying it.

## What is this?

The MCP Bridge enables OpenClaw agents (which are MCP **servers**) to consume external MCP tools (Linear, GitHub, etc.) via an HTTP-to-stdio translation layer.

**Problem:** OpenClaw agents are MCP SERVERS (they expose tools), not MCP CLIENTS (they consume tools).

**Solution:** HTTP bridge that wraps stdio MCP servers and exposes them via REST API.

## Quick Links

- [Code](./mcp-bridge/) — the runnable package (replaces the copy-paste server from the old deploy guide)
- [Architecture](./MCP-BRIDGE-ARCHITECTURE.md) — How it works, data flow, protocol details
- [API Documentation](./MCP-BRIDGE-API.md) — All endpoints, parameters, examples
- [Deployment Guide](./MCP-BRIDGE-DEPLOY.md) — Setup, installation, configuration
- [Troubleshooting](./MCP-BRIDGE-TROUBLESHOOTING.md) — Common issues and fixes

## Quick Start

### For Users (via Discord)

Use any OpenClaw agent with the `mcp-tools` skill enabled:

```
@your-agent search Linear for "infrastructure" issues
@your-agent create a Linear issue titled "Fix deployment bug"
@your-agent list my assigned GitHub issues
```

### For Developers (via cURL)

```bash
# Health check
curl http://localhost:5555/health

# List all Linear tools
curl http://localhost:5555/linear/tools | jq '.result.tools[].name'

# Search Linear issues
curl -X POST http://localhost:5555/linear/search_issues \
  -H 'Content-Type: application/json' \
  -d '{"query": "test", "limit": 5}' | \
  jq '.result.content[0].text | fromjson'

# Create a Linear issue
curl -X POST http://localhost:5555/linear/create_issue \
  -H 'Content-Type: application/json' \
  -d '{"title": "Test from API", "teamId": "YOUR-TEAM-ID"}'
```

## Component Status

| Component    | Location                                   | Status                                                            |
| ------------ | ------------------------------------------ | ----------------------------------------------------------------- |
| HTTP Wrapper | Any Linux host (port 5555)                 | Reference implementation — [`mcp-bridge/`](./mcp-bridge/) package |
| Linear MCP   | @hatcloud/linear-mcp                       | ✅ 17 tools                                                       |
| GitHub MCP   | github-mcp                                 | ✅ 2+ tools                                                       |
| Agent Skill  | ~/.openclaw-<agent-name>/skills/mcp-tools/ | Template in deploy guide                                          |

## Architecture Overview

```
┌─────────────────┐      HTTP POST       ┌─────────────────────┐
│  OpenClaw Agent │ ───────────────────► │  MCP HTTP Wrapper   │
│ (mcp-tools skill) │ <───────────────── │  Port 5555          │
└─────────────────┘      JSON Response   └─────────────────────┘
                                                 │
                                                 │ stdio + JSON-RPC
                                                 ▼
┌─────────────────────────────────────────────────────────────────┐
│                      MCP Server Layer                           │
├─────────────────────────┬───────────────────────────────────────┤
│  Linear MCP Server      │  GitHub MCP Server                    │
│  - 17 tools             │  - 12+ tools                          │
│  - stdio transport      │  - stdio transport                    │
└─────────────────────────┴───────────────────────────────────────┘
```

See [MCP-BRIDGE-ARCHITECTURE.md](./MCP-BRIDGE-ARCHITECTURE.md) for detailed architecture.

## Available Tools

### Linear (17 tools)

| Tool                 | Description                                          |
| -------------------- | ---------------------------------------------------- |
| `get_issue`          | Get full issue details with comments and sub-issues  |
| `list_issues`        | List issues with filters (assignee, state, priority) |
| `create_issue`       | Create new issue with title, description, labels     |
| `update_issue`       | Update existing issue fields                         |
| `search_issues`      | Full-text search across issues                       |
| `get_teams`          | List all teams                                       |
| `get_projects`       | List all projects                                    |
| `get_status_map`     | Get status names and IDs for a team                  |
| `create_comment`     | Add comment to an issue                              |
| `list_comments`      | List comments on an issue                            |
| `create_attachment`  | Upload attachment to issue                           |
| `update_project`     | Update project metadata                              |
| `create_project`     | Create new project                                   |
| `get_status_map`     | Get workflow states for team                         |
| `bulk_update_issues` | Update multiple issues at once                       |
| `delete_issue`       | Delete an issue                                      |
| `archive_issue`      | Archive an issue                                     |

### GitHub (2+ tools)

| Tool           | Description               |
| -------------- | ------------------------- |
| `list_issues`  | List repository issues    |
| `create_issue` | Create repository issue   |
| `add`          | Add content to repository |

See [MCP-BRIDGE-API.md](./MCP-BRIDGE-API.md) for complete API reference.

## Response Format

All endpoints return JSON following MCP protocol:

```json
{
  "result": {
    "content": [
      {
        "type": "text",
        "text": "[...JSON stringified data...]"
      }
    ]
  }
}
```

**Important:** Parse the nested `.text` field:

```bash
# Extract actual data
curl ... | jq '.result.content[0].text | fromjson'

# Extract specific field
curl ... | jq '.result.content[0].text | fromjson | .[0].title'
```

## Project Files

### Documentation (this repo)

```
agent-gateway/
├── MCP-BRIDGE-README.md              # This file
├── MCP-BRIDGE-ARCHITECTURE.md        # Architecture documentation
├── MCP-BRIDGE-API.md                 # API reference
├── MCP-BRIDGE-DEPLOY.md              # Deployment guide
└── MCP-BRIDGE-TROUBLESHOOTING.md     # Troubleshooting guide
```

### Server Files (bridge host)

```
<path-to-checkout>/mcp-bridge/        # the runnable package (npm install && npm start)
├── src/                              # bridge code (server.js is the entry point)
├── servers.json                      # your server config — never committed (gitignored)
└── package.json

~/.config/systemd/user/
└── mcp-http-wrapper.service          # Systemd service

~/.openclaw-<agent-name>/skills/mcp-tools/
└── SKILL.md                          # OpenClaw skill definition
```

## Service Management

```bash
# SSH into the bridge host
ssh user@<your-host>

# Check status
systemctl --user status mcp-http-wrapper

# Restart service
systemctl --user restart mcp-http-wrapper

# View logs
journalctl --user -u mcp-http-wrapper -f

# Enable at boot
systemctl --user enable mcp-http-wrapper

# Disable
systemctl --user disable mcp-http-wrapper
```

## API Endpoints

### Health

```
GET /health
```

### Linear

```
GET  /linear/tools          # List all Linear tools
POST /linear/call           # Call any Linear tool
POST /linear/:tool          # Call specific Linear tool
```

### GitHub

```
GET  /github/tools          # List all GitHub tools
POST /github/call           # Call any GitHub tool
POST /github/:tool          # Call specific GitHub tool
```

See [MCP-BRIDGE-API.md](./MCP-BRIDGE-API.md) for complete API documentation.

## Security

| Aspect          | Status          | Notes                                           |
| --------------- | --------------- | ----------------------------------------------- |
| Network         | Private network | Trusted network (VPN/overlay or firewalled LAN) |
| Authentication  | None            | Planned for v5                                  |
| API Key Storage | Plaintext       | On secured server                               |
| Access Control  | Network-level   | Firewall / network ACLs                         |

**Credentials live in env vars** (`LINEAR_API_KEY` / `GITHUB_TOKEN`) referenced from `servers.json` — never committed (`mcp-bridge/servers.json` is gitignored)

## Performance

| Metric              | Value         | Notes                            |
| ------------------- | ------------- | -------------------------------- |
| Request latency     | 500-2000ms    | Spawning new process per request |
| Memory overhead     | ~15-20MB      | Node.js + Express                |
| Timeout             | 8 seconds     | Per-request                      |
| Concurrent requests | 1 per process | Isolated spawning                |

## Deployment

See [MCP-BRIDGE-DEPLOY.md](./MCP-BRIDGE-DEPLOY.md) for:

- Full deployment instructions
- API key setup
- OpenClaw skill configuration
- Deploying to other agents
- Adding new MCP servers

## Troubleshooting

See [MCP-BRIDGE-TROUBLESHOOTING.md](./MCP-BRIDGE-TROUBLESHOOTING.md) for:

- Service not running
- MCP server errors
- Network issues
- OpenClaw integration problems
- Response parsing issues

Quick diagnostic:

```bash
curl http://localhost:5555/health && \
  curl http://localhost:5555/linear/tools | jq '.result.tools | length' && \
  curl http://localhost:5555/github/tools | jq '.result.tools | length'
```

## Roadmap

- [ ] **v5.0** — Process pooling (persistent connections)
- [ ] **v5.0** — Authentication layer
- [ ] **v6.0** — Native OpenClaw MCP client plugin
- [ ] **Future** — WebSocket/SSE for real-time updates
- [ ] **Future** — More MCP servers (Slack, Notion, Database)
- [ ] **Future** — Metrics and monitoring

## Contributing

To add a new MCP server:

1. Get API credentials
2. Add an entry to `mcp-bridge/servers.json` (see "Adding a server" in [mcp-bridge/README.md](./mcp-bridge/README.md)) — endpoints are exposed automatically
3. Restart service: `systemctl --user restart mcp-http-wrapper`

See [Deployment Guide](./MCP-BRIDGE-DEPLOY.md) for detailed instructions.

## Version History

| Version | Date       | Changes                                           |
| ------- | ---------- | ------------------------------------------------- |
| 4.0     | 2026-05-13 | Production ready, 17 Linear tools, OpenClaw skill |
| 3.0     | 2026-05-13 | Added `notifications/initialized` handshake       |
| 2.0     | 2026-05-13 | Fixed MCP protocol implementation                 |
| 1.0     | 2026-05-12 | Initial prototype                                 |

## Support

For issues or questions:

1. Check [Troubleshooting](./MCP-BRIDGE-TROUBLESHOOTING.md)
2. Run diagnostic: `~/diagnose-mcp-bridge.sh` (on the bridge host)
3. Check logs: `journalctl --user -u mcp-http-wrapper -n 100`

## Related Projects

- **Agent Gateway** — Heartbeat monitoring and message routing for OpenClaw agents
- **OpenClaw** — Discord-based AI agent platform
- **Hermes** — Alternative agent platform with native MCP support
- **MCP Protocol** — Model Context Protocol specification

## License

MIT

---

**Last Updated:** 2026-05-13
**Maintainer:** Jordan (newell)
**Deployment:** Portable — no fixed infrastructure; redeploy on any Linux host via the deployment guide
