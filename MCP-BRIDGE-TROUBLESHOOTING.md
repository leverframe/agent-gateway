> **Note (2026-11-28):** Fleet identifiers (hostnames, tailnet IPs, agent maps) are
> redacted per fleet repo policy — live topology lives in the vault (`30_AGENT_OPS/`).
> Several hosts referenced here were decommissioned after this doc was written.

# MCP Bridge — Troubleshooting Guide

## Quick Diagnosis

```bash
# Run full diagnostic
curl http://<bridge-host-ip>:5555/health && \
  curl http://<bridge-host-ip>:5555/linear/teams | jq '.result.tools | length' && \
  curl http://<bridge-host-ip>:5555/github/tools | jq '.result.tools | length'
```

Expected output:

```json
{"status":"ok","v":4}
17
2
```

---

## Service Issues

### Service not running

**Symptoms:**

- `curl: (7) Failed to connect`
- Connection refused

**Diagnosis:**

```bash
ssh newell@<bridge-host-ip>
systemctl --user status mcp-http-wrapper
```

**Solutions:**

1. If service is not found:

   ```bash
   # Recreate service file
   cat > ~/.config/systemd/user/mcp-http-wrapper.service << 'EOF'
   [Unit]
   Description=MCP HTTP Wrapper Service
   After=network.target

   [Service]
   Type=simple
   WorkingDirectory=%h/mcp-http-wrapper
   ExecStart=/usr/bin/node %h/mcp-http-wrapper/server.js
   Restart=always
   RestartSec=5

   [Install]
   WantedBy=default.target
   EOF

   systemctl --user daemon-reload
   systemctl --user enable mcp-http-wrapper
   systemctl --user start mcp-http-wrapper
   ```

2. If service failed:

   ```bash
   # Check logs
   journalctl --user -u mcp-http-wrapper -n 50

   # Check if port is in use
   ss -tlnp | grep 5555

   # Kill conflicting process
   sudo lsof -ti:5555 | xargs kill -9

   # Restart service
   systemctl --user restart mcp-http-wrapper
   ```

3. If systemd linger not enabled:
   ```bash
   # Enable linger (service survives logout)
   sudo loginctl enable-linger newell
   ```

### Service crash loops

**Symptoms:**

- Service status shows "Restarting" repeatedly
- Logs show port binding errors

**Diagnosis:**

```bash
journalctl --user -u mcp-http-wrapper -n 100 | grep -i error
```

**Common causes:**

1. **Port already in use:**

   ```bash
   # Find what's using port 5555
   sudo lsof -i:5555

   # Kill the process
   sudo kill -9 $(sudo lsof -ti:5555)

   # Restart service
   systemctl --user restart mcp-http-wrapper
   ```

2. **Node.js not found:**

   ```bash
   # Check node path
   which node

   # Update ExecStart in service file if needed
   # Use full path: /usr/bin/node or $(which node)
   ```

3. **Syntax error in server.js:**

   ```bash
   # Test syntax
   node -c ~/mcp-http-wrapper/server.js

   # If error, edit and fix
   vim ~/mcp-http-wrapper/server.js
   ```

---

## MCP Server Issues

### MCP servers not found

**Symptoms:**

- `Error: spawn npx ENOENT`
- `npx: command not found`

**Diagnosis:**

```bash
# Check npx
which npx

# Test MCP server directly
npx @hatcloud/linear-mcp
```

**Solutions:**

1. Install Node.js and npm:

   ```bash
   # Ubuntu/Debian
   sudo apt update
   sudo apt install nodejs npm

   # Or use nvm
   curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.0/install.sh | bash
   source ~/.bashrc
   nvm install 18
   ```

2. Reinstall MCP servers:
   ```bash
   npm cache clean --force
   npx @hatcloud/linear-mcp --version
   npx github-mcp --version
   ```

### API key errors

**Symptoms:**

- `Unauthorized`
- `401`
- `Invalid API key`

**Diagnosis:**

```bash
# Check API key in server.js
grep LINEAR_API_KEY ~/mcp-http-wrapper/server.js
grep GITHUB_TOKEN ~/mcp-http-wrapper/server.js
```

**Solutions:**

1. Verify Linear API key:

   ```bash
   curl -H "Authorization: Bearer lin_api_YOUR_KEY" \
     https://api.linear.app/graphql \
     -d '{"query": "{ viewer { id } }"}'
   ```

2. Verify GitHub token:

   ```bash
   curl -H "Authorization: token gho_YOUR_TOKEN" \
     https://api.github.com/user
   ```

3. Update keys in server.js:
   ```bash
   vim ~/mcp-http-wrapper/server.js
   # Update LINEAR_API_KEY and GITHUB_TOKEN
   systemctl --user restart mcp-http-wrapper
   ```

### MCP protocol errors

**Symptoms:**

- `No response`
- `Timeout`
- Empty result arrays

**Diagnosis:**

```bash
# Test MCP server directly
cd /tmp
cat > test-mcp.js << 'EOF'
const { spawn } = require('child_process');
const proc = spawn('npx', ['@hatcloud/linear-mcp'], {
  env: { LINEAR_API_KEY: 'YOUR_KEY' }
});
proc.stdout.on('data', (d) => console.log('OUT:', d.toString()));
proc.stderr.on('data', (d) => console.error('ERR:', d.toString()));
setTimeout(() => proc.stdin.write(JSON.stringify({
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2024-11-05', capabilities: {},
    clientInfo: { name: 'test', version: '1.0' } }
}) + '\n'), 1000);
EOF
node test-mcp.js
```

**Common issues:**

1. **Missing `notifications/initialized`:**
   - Ensure server.js sends this notification after initialize
   - Add 500ms delay between initialize and initialized

2. **Timeout too short:**
   - Increase timeout in callMCPServer function (8000ms → 15000ms)

3. **Wrong protocol version:**
   - Ensure `protocolVersion: "2024-11-05"`

---

## Network Issues

### Cannot connect from remote machine

**Symptoms:**

- `Connection timed out`
- `No route to host`

**Diagnosis:**

```bash
# Check if port is listening
ss -tlnp | grep 5555

# Check firewall
sudo ufw status
```

**Solutions:**

1. Ensure server binds to 0.0.0.0:

   ```javascript
   app.listen(PORT, '0.0.0.0', () => { ... });
   ```

2. Configure firewall:

   ```bash
   # Allow from Tailscale network
   sudo ufw allow from 100.0.0.0/8 to any port 5555

   # Or allow all
   sudo ufw allow 5555
   ```

3. Check Tailscale:

   ```bash
   # Verify Tailscale is running
   tailscale status

   # Check IP
   tailscale ip -4
   ```

### Slow responses

**Symptoms:**

- Requests take 5-10 seconds
- Frequent timeouts

**Diagnosis:**

```bash
# Time the request
time curl http://<bridge-host-ip>:5555/linear/teams

# Check system resources
top
```

**Solutions:**

1. Increase timeout:

   ```javascript
   // In server.js, change timeout from 8000 to 15000
   const timer = setTimeout(() => { ... }, 15000);
   ```

2. Check network latency:

   ```bash
   ping <bridge-host-ip>
   ```

3. Check for high CPU/memory:
   ```bash
   ps aux | grep node
   ```

---

## OpenClaw Integration Issues

### Skill not loading

**Symptoms:**

- Agent says "I don't have access to MCP tools"
- Tools not available

**Diagnosis:**

```bash
# Check skill exists
ls -la ~/.openclaw-<agent>/skills/mcp-tools/

# Check skill is enabled
grep -A5 mcp-tools ~/.openclaw-<agent>/openclaw.json
```

**Solutions:**

1. Create skill if missing:

   ```bash
   mkdir -p ~/.openclaw-<agent>/skills/mcp-tools
   # Create SKILL.md (see deployment guide)
   ```

2. Enable in config:

   ```bash
   vim ~/.openclaw-<agent>/openclaw.json
   # Add: "mcp-tools": {"enabled": true}
   ```

3. Restart gateway:
   ```bash
   ~/.hermes/hermes-agent/venv/bin/hermes gateway restart
   ```

### Agent returns curl errors

**Symptoms:**

- Agent says "curl: command not found"
- "No such file or directory"

**Diagnosis:**

```bash
# Check if curl is available
which curl

# Test from agent's environment
curl http://<bridge-host-ip>:5555/health
```

**Solutions:**

1. Install curl:

   ```bash
   sudo apt install curl
   ```

2. Use JavaScript fetch instead (if agent supports):
   - Update skill documentation to use fetch

---

## Response Parsing Issues

### Empty or malformed responses

**Symptoms:**

- `.result` is undefined
- `.content[0].text` is not valid JSON

**Diagnosis:**

```bash
# Raw response
curl -X POST http://<bridge-host-ip>:5555/linear/list_issues \
  -H 'Content-Type: application/json' \
  -d '{}'

# With response inspection
curl -X POST http://<bridge-host-ip>:5555/linear/list_issues \
  -H 'Content-Type: application/json' \
  -d '{}' -v
```

**Common issues:**

1. **MCP server returned error:**

   ```json
   {
     "error": {
       "code": -32601,
       "message": "Method not found"
     }
   }
   ```

   - Check tool name spelling
   - Verify MCP server supports the tool

2. **Nested JSON:**
   - The `.text` field contains JSON stringified data
   - Parse it: `JSON.parse(result.content[0].text)`

3. **Empty result array:**
   - Tool executed but no data found
   - Check query parameters

---

## Performance Issues

### High memory usage

**Diagnosis:**

```bash
ps aux | grep node | grep mcp-http-wrapper
```

**Solutions:**

1. Add memory limits to systemd service:

   ```ini
   [Service]
   MemoryMax=100M
   ```

2. Restart service periodically (cron):
   ```bash
   crontab -e
   # Add: 0 3 * * * systemctl --user restart mcp-http-wrapper
   ```

### Slow response times

**Diagnosis:**

```bash
# Measure response time
time curl -X POST http://<bridge-host-ip>:5555/linear/list_issues \
  -H 'Content-Type: application/json' -d '{}'
```

**Solutions:**

1. Pre-warm MCP servers (make them persistent)
2. Use process pooling instead of spawning
3. Cache frequently accessed data

---

## Log Analysis

### Enable debug logging

Add to server.js:

```javascript
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  console.log("Body:", JSON.stringify(req.body));
  next();
});
```

### Common log patterns

| Log entry      | Meaning                     | Action                   |
| -------------- | --------------------------- | ------------------------ |
| `EADDRINUSE`   | Port already in use         | Kill conflicting process |
| `ENOENT npx`   | npx not found               | Install Node.js/npm      |
| `Timeout`      | MCP server slow/no response | Increase timeout         |
| `Unauthorized` | Invalid API key             | Rotate API keys          |
| `spawn ENOENT` | Command not found           | Install MCP server       |

---

## Getting Help

### Information to collect

```bash
# Service status
systemctl --user status mcp-http-wrapper

# Recent logs
journalctl --user -u mcp-http-wrapper -n 100

# Port binding
ss -tlnp | grep 5555

# Node version
node --version
npm --version

# MCP server versions
npx @hatcloud/linear-mcp --version
npx github-mcp --version

# Test response
curl -v http://localhost:5555/health
curl -v http://localhost:5555/linear/teams 2>&1 | head -50
```

### Useful commands

```bash
# Full diagnostic
cat > ~/diagnose-mcp-bridge.sh << 'EOF'
#!/bin/bash
echo "=== Service Status ==="
systemctl --user status mcp-http-wrapper --no-pager

echo -e "\n=== Recent Logs ==="
journalctl --user -u mcp-http-wrapper -n 20 --no-pager

echo -e "\n=== Port Binding ==="
ss -tlnp | grep 5555

echo -e "\n=== Health Check ==="
curl -s http://localhost:5555/health

echo -e "\n=== Linear Tools Count ==="
curl -s http://localhost:5555/linear/teams | jq '.result.tools | length'

echo -e "\n=== Process Info ==="
ps aux | grep -E 'node.*mcp|5555' | grep -v grep
EOF

chmod +x ~/diagnose-mcp-bridge.sh
~/diagnose-mcp-bridge.sh
```

---

## Recovery Procedures

### Full reset

```bash
# Stop service
systemctl --user stop mcp-http-wrapper

# Kill any lingering processes
pkill -f "mcp-http-wrapper"
sudo lsof -ti:5555 | xargs -r kill -9

# Reinstall dependencies
cd ~/mcp-http-wrapper
rm -rf node_modules package-lock.json
npm install

# Restart service
systemctl --user start mcp-http-wrapper

# Verify
systemctl --user status mcp-http-wrapper
curl http://localhost:5555/health
```

### Restore from backup

```bash
# Extract backup
tar xzf mcp-bridge-backup-YYYYMMDD.tar.gz -C /

# Reload and restart
systemctl --user daemon-reload
systemctl --user restart mcp-http-wrapper
```
