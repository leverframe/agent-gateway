> **Note (2026-11-28):** Fleet identifiers (hostnames, tailnet IPs, agent maps) are
> redacted per fleet repo policy — live topology lives in the vault (`30_AGENT_OPS/`).
> Several hosts referenced here were decommissioned after this doc was written.

<div align="center">
  <img src="https://github.com/leverframe/agent-gateway/raw/master/assets/header.png" width="1280" alt="Agent Gateway">
  <br>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-BUSL--1.1-FFB000?style=flat-square&labelColor=111213" alt="License: BUSL-1.1"></a>
</div>

---

Plugin-based gateway for routing platform messages (Discord, Slack, Telegram, API) to AI agents.

## Projects

### 1. Agent Gateway (Main)

Plugin-based message routing system for AI agents.

### 2. MCP Bridge 🆕

HTTP-to-stdio bridge that enables OpenClaw agents to consume external MCP tools (Linear, GitHub).

**Documentation:**

- [MCP Bridge README](./MCP-BRIDGE-README.md) — Overview
- [Architecture](./MCP-BRIDGE-ARCHITECTURE.md) — How it works
- [API Reference](./MCP-BRIDGE-API.md) — All endpoints
- [Deployment Guide](./MCP-BRIDGE-DEPLOY.md) — Setup instructions
- [Troubleshooting](./MCP-BRIDGE-TROUBLESHOOTING.md) — Common issues

**Status:** ✅ Production (<bridge-host>:5555)

---

## Agent Gateway Quick Start

**For heartbeat monitoring only** (recommended first step):

```bash
npm run heartbeat
# Dashboard: http://localhost:3001
```

**Full gateway with routing:**

```bash
npm start
```

## Architecture

```
Tailscale Network
│
├── Heartbeat Collector (3001)
│   └── Pings all agents every 30s → Dashboard + Discord alerts
│
├── Gateway (3000) - optional, for message routing
│   ├── Discord Plugin ──┐
│   ├── Slack Plugin ────┤
│   ├── Telegram Plugin ─┼──> Router ──> Agent Fleet (HTTP)
│   └── API Plugin ──────┘
│
└── Agent Fleet (OpenClaw)
    ├── <agent>  (<bridge-host-ip>:18790)
    ├── <agent> (<bridge-host-ip>:18793)
    └── ... (15 agents total)
```

## Heartbeat Monitoring

The heartbeat collector provides real-time fleet monitoring with enhanced metrics:

### Features

- **RAM Usage** per agent (MB)
- **CPU Usage** per agent (%)
- **Response Time** (latency in ms)
- **Status History** (last 10 data points)
- **Visual Dashboard** with progress bars
- **JSON API** for integrations
- **Discord alerts** on status changes or resource warnings

### Access Points

- **Dashboard** at `http://localhost:3001` (auto-refreshes every 30s)
- **Standalone Dashboard** at `http://localhost:3001/dashboard`
- **JSON API** at `http://localhost:3001/api/status`

**Configuration:**

```bash
# .env
HEARTBEAT_PORT=3001
WEBHOOK_URL=https://discord.com/api/webhooks/...  # Optional Discord alerts
```

### Metrics Collected

| Metric  | Source                                  | Thresholds                                   |
| ------- | --------------------------------------- | -------------------------------------------- |
| Status  | `/health` endpoint ok flag              | ok, degraded, down                           |
| RAM     | `memory_used_mb` or `ram` from response | Green: <350MB, Warn: 350-450MB, Crit: >450MB |
| CPU     | `cpu_percent` or `cpu` from response    | Green: <60%, Warn: 60-80%, Crit: >80%        |
| Latency | Measured ping time                      | Green: <200ms, Warn: 200-500ms, Crit: >500ms |

**Status codes:**

- 🟢 `ok` — Agent responding normally
- 🟡 `degraded` — Agent responding but with issues
- 🔴 `down` — Agent not responding

### API Response Format

```json
{
  "timestamp": "2026-05-13T12:00:00.000Z",
  "summary": {
    "total": 16,
    "ok": 15,
    "degraded": 0,
    "down": 1,
    "avgRam": 312,
    "avgCpu": "5.2",
    "avgLatency": 45
  },
  "agents": {
    "<agent>": {
      "name": "<agent>",
      "host": "<bridge-host-ip>",
      "port": 18789,
      "status": "ok",
      "ram": 298,
      "cpu": 3.5,
      "latency": 42,
      "lastSeen": "2026-05-13T12:00:00.000Z",
      "ramHistory": [295, 298, 302, 298],
      "cpuHistory": [3.2, 3.5, 4.1, 3.5],
      "latencyHistory": [45, 42, 48, 42]
    }
  }
}
```

## Agent Adapter Deployment

Each OpenClaw agent needs an adapter running. Deploy to all machines:

```bash
# From gateway directory
bash scripts/deploy-adapters.sh
```

This installs and starts adapters for all agents on their respective machines.

## Docker

```bash
docker-compose up -d
```

## Routing Format (when full gateway is running)

- `@<agent> hello` → Routes to <agent> agent
- `hello` → Routes to default agent (<agent>)

## Agent API

Each agent adapter exposes:

- `GET /health` — Health check
- `POST /process` — Process message (JSON body with platform, source, content)
