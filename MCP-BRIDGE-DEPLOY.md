> **Note (2026-11-28):** Fleet identifiers (hostnames, tailnet IPs, agent maps) are
> redacted per fleet repo policy — live topology lives in the vault (`30_AGENT_OPS/`).
> Several hosts referenced here were decommissioned after this doc was written.

# MCP Bridge — Deployment Guide

## Prerequisites

- Linux machine (<bridge-host> or similar)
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

## Step 2: Create Project Directory

```bash
ssh newell@<bridge-host-ip>
mkdir -p ~/mcp-http-wrapper
cd ~/mcp-http-wrapper
```

## Step 3: Install Dependencies

```bash
npm init -y
npm install express
```

## Step 4: Create Server Code

Create `server.js`:

```javascript
import express from "express";
import { spawn } from "child_process";

const app = express();
app.use(express.json());

const CONFIG = {
  linear: {
    command: "npx",
    args: ["@hatcloud/linear-mcp"],
    env: { LINEAR_API_KEY: "lin_api_YOUR_KEY_HERE" },
  },
  github: {
    command: "npx",
    args: ["github-mcp", "stdio"],
    env: { GITHUB_TOKEN: "gho_YOUR_TOKEN_HERE" },
  },
};

async function callMCPServer(server, method, params = {}) {
  const config = CONFIG[server];
  const proc = spawn(config.command, config.args, {
    env: { ...process.env, ...config.env },
    timeout: 15000,
  });

  const responses = [];

  proc.stdout.on("data", (data) => {
    const lines = data
      .toString()
      .split("\n")
      .filter((line) => line.trim());
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        responses.push(obj);
      } catch (e) {}
    }
  });

  // MCP Protocol handshake
  proc.stdin.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "mcp-http-wrapper", version: "1.0.0" },
      },
    }) + "\n",
  );

  await new Promise((r) => setTimeout(r, 500));

  proc.stdin.write(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }) + "\n",
  );

  await new Promise((r) => setTimeout(r, 200));

  proc.stdin.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method,
      params,
    }) + "\n",
  );

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      proc.kill();
      resolve(
        responses.length > 0
          ? responses[responses.length - 1]
          : { error: "timeout" },
      );
    }, 8000);

    proc.on("close", () => {
      clearTimeout(timer);
      if (responses.length > 0) {
        resolve(responses[responses.length - 1]);
      } else {
        reject(new Error("No response"));
      }
    });
  });
}

// Linear endpoints
app.get("/linear/teams", async (req, res) => {
  try {
    const result = await callMCPServer("linear", "tools/list");
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/linear/call", async (req, res) => {
  try {
    const result = await callMCPServer("linear", "tools/call", {
      name: req.body.tool,
      arguments: req.body.args || {},
    });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/linear/:tool", async (req, res) => {
  try {
    const result = await callMCPServer("linear", "tools/call", {
      name: req.params.tool,
      arguments: req.body || {},
    });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GitHub endpoints
app.get("/github/tools", async (req, res) => {
  try {
    const result = await callMCPServer("github", "tools/list");
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/github/call", async (req, res) => {
  try {
    const result = await callMCPServer("github", "tools/call", {
      name: req.body.tool,
      arguments: req.body.args || {},
    });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/github/:tool", async (req, res) => {
  try {
    const result = await callMCPServer("github", "tools/call", {
      name: req.params.tool,
      arguments: req.body || {},
    });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/health", (req, res) => res.json({ status: "ok", v: 4 }));

const PORT = 5555;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`MCP HTTP Wrapper v4 running on port ${PORT}`);
});
```

**IMPORTANT:** Replace `lin_api_YOUR_KEY_HERE` and `gho_YOUR_TOKEN_HERE` with your actual keys.

## Step 5: Test Manually

```bash
# Start the server
node server.js

# In another terminal, test it
curl http://localhost:5555/health
curl http://localhost:5555/linear/teams | jq '.result.tools | length'
```

Expected output:

```json
{"status":"ok","v":4}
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
WorkingDirectory=%h/mcp-http-wrapper
ExecStart=/usr/bin/node %h/mcp-http-wrapper/server.js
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
# Allow port 5555 on Tailscale
sudo ufw allow from 100.0.0.0/8 to any port 5555
```

## Step 9: Test from Remote Machine

```bash
# From another machine on Tailscale network
curl http://<bridge-host-ip>:5555/health
curl -X POST http://<bridge-host-ip>:5555/linear/search_issues \
  -H 'Content-Type: application/json' \
  -d '{"query": "test", "limit": 3}'
```

## Step 10: Deploy OpenClaw Skill

### Create Skill Directory

```bash
# On the OpenClaw agent machine (e.g., <agent>)
mkdir -p ~/.openclaw-<agent>/skills/mcp-tools
```

### Create Skill File

Create `~/.openclaw-<agent>/skills/mcp-tools/SKILL.md`:

```markdown
---
name: mcp-tools
description: Linear and GitHub MCP tools via HTTP bridge
---

## MCP Tools Access

You have access to Linear and GitHub MCP tools via HTTP bridge at http://<bridge-host-ip>:5555

### Linear Tools (17 tools)

\`\`\`bash

# List all Linear tools

curl -s http://<bridge-host-ip>:5555/linear/teams | jq '.result.tools[].name'

# Call any Linear tool

curl -s -X POST http://<bridge-host-ip>:5555/linear/call \\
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

curl -s http://<bridge-host-ip>:5555/github/tools | jq '.result.tools'

# Call GitHub tool

curl -s -X POST http://<bridge-host-ip>:5555/github/call \\
-H 'Content-Type: application/json' \\
-d '{"tool": "list_issues", "args": {...}}'
\`\`\`

## Response Format

All endpoints return JSON with MCP protocol response.
Parse the nested content: \`result.content[0].text\` contains JSON stringified data.
```

### Enable Skill in OpenClaw Config

Edit `~/.openclaw-<agent>/openclaw.json`:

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
@<agent> search Linear for "test" issues
@<agent> create a Linear issue titled "Test from Discord"
```

### Test from cURL

```bash
# Health check
curl http://<bridge-host-ip>:5555/health

# Linear tools count
curl http://<bridge-host-ip>:5555/linear/teams | jq '.result.tools | length'

# Search issues
curl -X POST http://<bridge-host-ip>:5555/linear/search_issues \
  -H 'Content-Type: application/json' \
  -d '{"query": "infra", "limit": 5}' | \
  jq '.result.content[0].text | fromjson'
```

## Deploying to Other Agents

To deploy to other OpenClaw agents:

1. Copy the skill directory:

   ```bash
   scp -r ~/.openclaw-<agent>/skills/mcp-tools \
       newell@target-machine:~/.openclaw-AGENTNAME/skills/
   ```

2. Enable in their `openclaw.json`:

   ```bash
   ssh newell@target-machine
   vim ~/.openclaw-AGENTNAME/openclaw.json
   # Add: "mcp-tools": {"enabled": true}
   ```

3. Restart their gateway

## Adding More MCP Servers

To add a new MCP server (e.g., Slack):

1. Install the MCP server:

   ```bash
   npm install -g @modelcontextprotocol/server-slack
   ```

2. Get API credentials (Slack token)

3. Add to CONFIG in server.js:

   ```javascript
   slack: {
     command: 'npx',
     args: ['-y', '@modelcontextprotocol/server-slack'],
     env: { SLACK_TOKEN: 'xoxb-your-token' }
   }
   ```

4. Add endpoints:

   ```javascript
   app.get("/slack/tools", async (req, res) => {
     const result = await callMCPServer("slack", "tools/list");
     res.json(result);
   });

   app.post("/slack/call", async (req, res) => {
     const result = await callMCPServer("slack", "tools/call", {
       name: req.body.tool,
       arguments: req.body.args || {},
     });
     res.json(result);
   });
   ```

5. Restart service:
   ```bash
   systemctl --user restart mcp-http-wrapper
   ```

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
2. Update `server.js` CONFIG section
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

- `~/mcp-http-wrapper/server.js`
- `~/.config/systemd/user/mcp-http-wrapper.service`
- `~/.openclaw-AGENTNAME/skills/mcp-tools/`

```bash
tar czf mcp-bridge-backup-$(date +%Y%m%d).tar.gz \
  ~/mcp-http-wrapper \
  ~/.config/systemd/user/mcp-http-wrapper.service \
  ~/.openclaw-*/skills/mcp-tools/
```
