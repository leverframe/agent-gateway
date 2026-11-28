> **Note (2026-11-28):** Fleet identifiers (hostnames, tailnet IPs, agent maps) are
> redacted per fleet repo policy — live topology lives in the vault (`30_AGENT_OPS/`).
> Several hosts referenced here were decommissioned after this doc was written.

# Deployment Guide

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Tailscale Network                         │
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
bash scripts/deploy-heartbeat.sh newell@<collector-host-ip>
```

This deploys to `<collector-host>` (<agent>'s machine) by default. Dashboard: http://<collector-host-ip>:3001

**Optional:** Add Discord webhook for alerts:

```bash
ssh newell@<collector-host-ip> "sudo nano /opt/heartbeat-collector/.env"
# Add: HEARTBEAT_WEBHOOK_URL=https://discord.com/api/webhooks/...
ssh newell@<collector-host-ip> "sudo systemctl restart heartbeat-collector"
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

# Check individual agent adapters
curl http://<bridge-host-ip>:19790/health  # <agent>
curl http://<bridge-host-ip>:19793/health  # <agent>
# etc.
```

## Ports Reference

| Agent   | Machine          | OpenClaw | Adapter |
| ------- | ---------------- | -------- | ------- |
| <agent> | <bridge-host>    | 18790    | 19790   |
| <agent> | <bridge-host>    | 18793    | 19793   |
| <agent> | <bridge-host>    | 18792    | 19792   |
| <agent> | <bridge-host>    | 18791    | 19791   |
| <agent> | <host-1>         | 18790    | 19790   |
| <agent> | <host-1>         | 18791    | 19791   |
| <agent> | <host-1>         | 18792    | 19792   |
| <agent> | <host-1>         | 18793    | 19793   |
| <agent> | <laptop-host>    | 18791    | 19891   |
| <agent> | <laptop-host>    | 18792    | 19892   |
| <agent> | <laptop-host>    | 18794    | 19894   |
| <agent> | <laptop-host>    | 18793    | 19893   |
| <agent> | <collector-host> | 18797    | 19897   |
