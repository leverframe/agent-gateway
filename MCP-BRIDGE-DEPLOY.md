# MCP Bridge — Deployment Guide

## Prerequisites

- Linux machine reachable from your agents
- Node.js 18+ installed
- npx available
- systemd (for service management)
- Linear API key
- GitHub personal access token

## Step 1: Get API Keys

### Linear API Key

1. Go to https://linear.app/settings/api
2. Click "Create new API key"
3. Give it a name (e.g., "MCP Bridge")
4. Select scopes: Read, Write, Issues, Projects, Teams, Comments
5. Copy the key (starts with `lin_api_`)

### GitHub Token

1. Go to https://github.com/settings/tokens
2. Click "Generate new token" → "Fine-grained token"
3. Give it a name (e.g., "MCP Bridge")
4. Select repositories (or "All repositories")
5. Select scopes: Issues, Repositories (read/write)
6. Copy the token (starts with `github_pat_` or `gho_`)

## Step 2: Log In to the Host

```bash
ssh user@<your-host>
```

No directory setup needed — the clone in Step 4 creates everything.

## Step 3: Install Dependencies

Nothing to install by hand — the bridge spawns each MCP server via `npx` per
call, and `npm install` inside `mcp-bridge/` (Step 4) pulls the bridge's own
dependencies.

## Step 4: Get the bridge code

The bridge is a real package in this repo:

```bash
git clone https://github.com/leverframe/agent-gateway.git
cd agent-gateway/mcp-bridge
npm install
cp servers.example.json servers.json
```

Edit `servers.json`: keep the servers you want, set env-var names for keys
(`"$LINEAR_API_KEY"` reads `LINEAR_API_KEY` from the process environment —
never put literal keys in `servers.json`). Export the keys before starting:

```bash
export LINEAR_API_KEY=lin_api_...
export GITHUB_TOKEN=gho_...
```

## Step 5: Test Manually

```bash
# From the mcp-bridge directory
npm start

# In another terminal, test it
curl http://localhost:5555/health
curl http://localhost:5555/linear/tools | jq '.result.tools | length'
```

Expected output:

```json
{"status":"ok","servers":["linear","github"]}
17
```

## Step 6: Create Systemd Service

Create `~/.config/systemd/user/mcp-http-wrapper.service`:

```ini
[Unit]
Description=MCP HTTP Wrapper Service
After=network.target

[Service]
Type=simple
WorkingDirectory=%h/agent-gateway/mcp-bridge
ExecStart=/usr/bin/node %h/agent-gateway/mcp-bridge/src/server.js
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=default.target
```

## Step 7: Enable and Start Service

```bash
# Reload systemd
systemctl --user daemon-reload

# Enable service (start on boot)
systemctl --user enable mcp-http-wrapper

# Start service
systemctl --user start mcp-http-wrapper

# Check status
systemctl --user status mcp-http-wrapper

# View logs
journalctl --user -u mcp-http-wrapper -f
```

## Step 8: Configure Firewall (if needed)

```bash
# Allow port 5555 from your trusted/private network (adjust the CIDR to your network)
sudo ufw allow from <trusted-cidr> to any port 5555
```

## Step 9: Test from Remote Machine

```bash
# From another machine on the private network
curl http://<your-host>:5555/health
curl -X POST http://<your-host>:5555/linear/search_issues \
  -H 'Content-Type: application/json' \
  -d '{"query": "test", "limit": 3}'
```

## Step 10: Deploy OpenClaw Skill

### Create Skill Directory

```bash
# On the OpenClaw agent machine
mkdir -p ~/.openclaw-<agent-name>/skills/mcp-tools
```

### Create Skill File

Create `~/.openclaw-<agent-name>/skills/mcp-tools/SKILL.md`:

```markdown
---
name: mcp-tools
description: Linear and GitHub MCP tools via HTTP bridge
---

## MCP Tools Access

You have access to Linear and GitHub MCP tools via HTTP bridge at http://<bridge-host>:5555
(use `localhost` if the agent runs on the same machine as the bridge)

### Linear Tools (17 tools)

\`\`\`bash

# List all Linear tools

curl -s http://<bridge-host>:5555/linear/tools | jq '.result.tools[].name'

# Call any Linear tool

curl -s -X POST http://<bridge-host>:5555/linear/call \\
-H 'Content-Type: application/json' \\
-d '{"tool": "list_issues", "args": {"limit": 5}}'
\`\`\`

Available Linear tools:

- \`get_issue\` - Get issue details
- \`list_issues\` - List issues with filters
- \`create_issue\` - Create new issue
- \`update_issue\` - Update existing issue
- \`search_issues\` - Search issues
- \`get_teams\` - List all teams
- \`get_projects\` - List projects
- \`create_comment\` - Add comment

### GitHub Tools

\`\`\`bash

# List GitHub tools

curl -s http://<bridge-host>:5555/github/tools | jq '.result.tools'

# Call GitHub tool

curl -s -X POST http://<bridge-host>:5555/github/call \\
-H 'Content-Type: application/json' \\
-d '{"tool": "list_issues", "args": {...}}'
\`\`\`

## Response Format

All endpoints return JSON with MCP protocol response.
Parse the nested content: \`result.content[0].text\` contains JSON stringified data.
```

### Enable Skill in OpenClaw Config

Edit `~/.openclaw-<agent-name>/openclaw.json`:

```json
{
  "skills": {
    "mcp-tools": {
      "enabled": true
    }
  }
}
```

### Restart OpenClaw Gateway

```bash
# For Hermes-managed agents
~/.hermes/hermes-agent/venv/bin/hermes gateway restart

# For standalone OpenClaw
killall openclaw && openclaw gateway start
```

## Verification

### Test from Discord

```
@your-agent search Linear for "test" issues
@your-agent create a Linear issue titled "Test from Discord"
```

### Test from cURL

```bash
# Health check
curl http://localhost:5555/health

# Linear tools count
curl http://localhost:5555/linear/tools | jq '.result.tools | length'

# Search issues
curl -X POST http://localhost:5555/linear/search_issues \
  -H 'Content-Type: application/json' \
  -d '{"query": "infra", "limit": 5}' | \
  jq '.result.content[0].text | fromjson'
```

## Deploying to Other Agents

To deploy to other OpenClaw agents:

1. Copy the skill directory:

   ```bash
   scp -r ~/.openclaw-<agent-name>/skills/mcp-tools \
       user@target-machine:~/.openclaw-<agent-name>/skills/
   ```

2. Enable in their `openclaw.json`:

   ```bash
   ssh user@target-machine
   vim ~/.openclaw-<agent-name>/openclaw.json
   # Add: "mcp-tools": {"enabled": true}
   ```

3. Restart their gateway

## Adding More MCP Servers

To add a new MCP server (e.g., Slack):

1. Get API credentials (Slack token)

2. Add an entry to `servers.json` (next to the existing servers):

   ```json
   "slack": {
     "command": "npx",
     "args": ["-y", "@modelcontextprotocol/server-slack"],
     "env": { "SLACK_TOKEN": "$SLACK_TOKEN" }
   }
   ```

3. Restart service:
   ```bash
   systemctl --user restart mcp-http-wrapper
   ```

The bridge exposes `GET /slack/tools`, `POST /slack/call`, and
`POST /slack/:tool` for every configured server automatically — no endpoint
code to add.

## Troubleshooting

See [MCP-BRIDGE-TROUBLESHOOTING.md](./MCP-BRIDGE-TROUBLESHOOTING.md)

## Maintenance

### Updating MCP Servers

```bash
# Update Linear MCP
npm update -g @hatcloud/linear-mcp

# Update GitHub MCP
npm update -g github-mcp

# Restart service
systemctl --user restart mcp-http-wrapper
```

### Rotating API Keys

1. Generate new API keys
2. Update `servers.json` (or re-export the env vars it references)
3. Restart service:
   ```bash
   systemctl --user restart mcp-http-wrapper
   ```

### Monitoring

```bash
# Check service status
systemctl --user status mcp-http-wrapper

# View recent logs
journalctl --user -u mcp-http-wrapper -n 50

# Follow logs
journalctl --user -u mcp-http-wrapper -f

# Check port binding
ss -tlnp | grep 5555
```

### Backup

Backup these files:

- `~/agent-gateway/mcp-bridge/` (the bridge package, incl. your `servers.json`)
- `~/.config/systemd/user/mcp-http-wrapper.service`
- `~/.openclaw-<agent-name>/skills/mcp-tools/`

```bash
tar czf mcp-bridge-backup-$(date +%Y%m%d).tar.gz \
  ~/agent-gateway/mcp-bridge \
  ~/.config/systemd/user/mcp-http-wrapper.service \
  ~/.openclaw-*/skills/mcp-tools/
```
