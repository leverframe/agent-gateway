# Agent Gateway

Plugin-based gateway that routes messages from platforms (Discord, Slack, Telegram, REST API) to AI agents over a private network. Includes heartbeat collector for fleet monitoring and MCP bridge for Linear/GitHub integrations.

## Tech Stack

Node.js (ESM) + Express + Discord.js + node-cron + Docker

## How to Build / Run

```bash
npm install
npm run dev          # node --watch src/index.js
npm start            # node src/index.js
npm run heartbeat    # Start heartbeat collector server
```

Docker: `docker compose up --build` (port 3000, host network mode).

## Key Directories and Files

```
src/index.js              # Gateway entry point
src/gateway/Gateway.js    # Core gateway orchestrator
src/plugins/DiscordPlugin.js  # Discord message routing
src/router/Router.js       # Agent selection/routing logic
src/agent/AgentAdapter.js  # Agent communication adapter
src/agent/AgentClient.js   # HTTP client for agent APIs
src/heartbeat/server.js    # Heartbeat collector HTTP server
src/config.js              # Configuration from env vars
public/                    # Static files (dashboard)
scripts/                   # Utility scripts
.env.example               # Required environment variables
Dockerfile                 # Node 20 Alpine, port 3000
docker-compose.yml         # Single service, host network
```

## Deployment

Runs on a private network reachable from your agents. Docker container or direct Node.js process on any Linux host. Gateway connects to agents wherever they run (Docker or bare Node per host).

## Gotchas

- Uses host network mode in Docker -- no port isolation
- .env file contains Discord bot token and agent URLs (in .gitignore)
- test-discord.js / test-simple.js / test-final.js are manual test scripts, not unit tests
- Heartbeat collector runs as a separate server (different npm script)
- MCP bridge docs cover Linear/GitHub HTTP integration (see MCP-BRIDGE-\*.md files)
- backup-agent-configs.sh backs up OpenClaw agent configurations
