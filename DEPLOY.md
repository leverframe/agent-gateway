# Deployment Guide

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Private Network                            │
│                                                              │
│  ┌──────────────────┐                                       │
│  │  Gateway Service │                                       │
│  │  (this repo)     │                                       │
│  │  Port 3000       │                                       │
│  └────────┬─────────┘                                       │
│           │                                                 │
│           │ HTTP (adapter ports = openclaw + 1000)          │
│           ▼                                                 │
│  ┌────────────────────────────────────────────────────┐    │
│  │              Agent Fleet                            │    │
│  │  ┌────────────────────────────────────────────┐    │    │
│  │  │ OpenClaw :18790  ───▶  Adapter :19790      │    │    │
│  │  │                  ───▶  /health             │    │    │
│  │  │                  ───▶  /process (HTTP)     │    │    │
│  │  └────────────────────────────────────────────┘    │    │
│  │  (repeated for each agent)                           │    │
│  └────────────────────────────────────────────────────┘    │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

## Step 1: Deploy Heartbeat Collector (Recommended First)

The heartbeat collector monitors all agents and provides a dashboard — no Discord @mentions needed.

```bash
cd E:/dev/projects/agent-gateway
bash scripts/deploy-heartbeat.sh user@<your-host>
```

This deploys to the target host over SSH. Dashboard: http://<your-host>:3001

**Optional:** Add Discord webhook for alerts:

```bash
ssh user@<your-host> "sudo nano /opt/heartbeat-collector/.env"
# Add: HEARTBEAT_WEBHOOK_URL=https://discord.com/api/webhooks/...
ssh user@<your-host> "sudo systemctl restart heartbeat-collector"
```

## Step 1.5: Deploy Full Gateway (Optional)

For message routing (@agent mentions), deploy the full gateway:

```bash
cd E:/dev/projects/agent-gateway
npm install
cp .env.example .env
# Edit .env with Discord credentials
npm start
```

## Step 2: Deploy Agent Adapters

Each agent needs an adapter service running alongside it.

### Manual deployment (single agent)

On the agent machine:

```bash
# Create directory
sudo mkdir -p /opt/agent-adapter

# Copy adapter file
scp src/agent/AgentAdapter.js user@host:/opt/agent-adapter/

# Create systemd service
sudo tee /etc/systemd/system/agent-adapter.service << EOF
[Unit]
Description=Agent Adapter
After=network.target

[Service]
Type=simple
User=YOUR_USER
WorkingDirectory=/opt/agent-adapter
ExecStart=/usr/bin/node /opt/agent-adapter/AgentAdapter.js 18790 agent-name
Restart=unless-stopped
Environment=DISCORD_TOKEN=your_token
Environment=DISCORD_CHANNEL_ID=your_channel

[Install]
WantedBy=multi-user.target
EOF

# Start
sudo systemctl daemon-reload
sudo systemctl enable agent-adapter
sudo systemctl start agent-adapter
```

### Fleet deployment

Edit `scripts/deploy-adapters.sh` with tokens, then run:

```bash
bash scripts/deploy-adapters.sh
```

## Step 3: Verify

```bash
# Check gateway
curl http://localhost:3000/health

# Check individual agent adapters (adapter port = agent's OpenClaw port + 1000)
curl http://<agent-host>:19790/health
curl http://<agent-host>:19793/health
# etc.
```

## Ports Reference

Adapter ports are derived from each agent's OpenClaw gateway port: **adapter = OpenClaw port + 1000**. Agents run wherever your fleet runs — the gateway only needs to reach each agent's host over the network.

| Agent   | Host     | OpenClaw | Adapter |
| ------- | -------- | -------- | ------- |
| agent-a | <host-a> | 18790    | 19790   |
| agent-b | <host-a> | 18791    | 19791   |
| agent-c | <host-b> | 18790    | 19790   |
| agent-d | <host-b> | 18793    | 19793   |

Pick any free OpenClaw port per host; the adapter port follows automatically.

### Dots run inside the gateway container

`dot spawn` launches child processes inside the gateway container. Dot `--cmd` paths must exist in the image, or be made visible via a volume mount in `docker-compose.yml`. Secrets for dots come from the gateway's own environment (`.env`); never pass secrets through `--env` flags, and `dots.json` never stores them.
