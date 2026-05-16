#!/bin/bash
# Deploy Heartbeat Collector - standalone, no adapters needed
# Usage: ./deploy-heartbeat.sh [host]

HOST=${1:-newell@100.96.24.76}
SERVICE_NAME="heartbeat-collector"

echo "Deploying heartbeat collector to $HOST..."

# Create directory and install
ssh "$HOST" << 'ENDSSH'
sudo mkdir -p /opt/heartbeat-collector
sudo chown $USER:$USER /opt/heartbeat-collector

# Create package.json
cat > /opt/heartbeat-collector/package.json << 'EOF'
{
  "name": "heartbeat-collector",
  "version": "1.0.0",
  "type": "module",
  "dependencies": {
    "node-cron": "^3.0.3",
    "express": "^4.18.2"
  }
}
EOF

# Create server (embeds the collector logic)
cat > /opt/heartbeat-collector/server.js << 'EOFJS'
import cron from 'node-cron';
import express from 'express';

const AGENTS = [
  { name: 'Darlene', host: '100.116.218.123', port: 18789 },
  { name: 'Donna', host: '100.116.218.123', port: 18790 },
  { name: 'Kate', host: '100.116.218.123', port: 18791 },
  { name: 'Scully', host: '100.116.218.123', port: 18792 },
  { name: 'Trinity', host: '100.116.218.123', port: 18795 },
  { name: 'Angela', host: '100.115.150.19', port: 18789 },
  { name: 'Cameron', host: '100.115.150.19', port: 18793 },
  { name: 'CJ', host: '100.115.150.19', port: 18790 },
  { name: 'Ada', host: '100.115.150.19', port: 18791 },
  { name: 'Lucy', host: '100.115.150.19', port: 18792 },
  { name: 'Rooney', host: '100.115.150.19', port: 18794 },
  { name: 'Andy', host: '100.115.19.121', port: 18789 },
  { name: 'Jessica', host: '100.115.19.121', port: 18790 },
  { name: 'Peggy', host: '100.115.19.121', port: 18791 },
  { name: 'Wendy', host: '100.115.19.121', port: 18792 },
  { name: 'Clifford', host: '100.96.24.76', port: 18797 },
];

const agentStatus = new Map();
AGENTS.forEach(a => agentStatus.set(a.name, { ...a, status: 'unknown', lastSeen: null, consecutiveFails: 0 }));

async function pingAgent(agent) {
  const start = Date.now();
  try {
    const res = await fetch(`http://${agent.host}:${agent.port}/health`, { signal: AbortSignal.timeout(3000) });
    const data = await res.json();
    return { status: data.ok ? 'ok' : 'degraded', latency: Date.now() - start };
  } catch {
    return { status: 'down', latency: 3000 };
  }
}

async function checkAll() {
  const results = [];
  for (const [name, state] of agentStatus) {
    const result = await pingAgent(state);
    const prev = state.status;
    agentStatus.set(name, { ...state, ...result, lastCheck: new Date().toISOString(), lastSeen: result.status === 'ok' ? new Date().toISOString() : state.lastSeen, consecutiveFails: result.status === 'ok' ? 0 : state.consecutiveFails + 1 });
    results.push({ name, ...result, prev, changed: prev !== result.status });
  }
  return results;
}

function sendWebhook(msg) {
  if (!process.env.WEBHOOK_URL) return;
  fetch(process.env.WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: msg }) }).catch(() => {});
}

const app = express();
app.get('/api/status', async (req, res) => {
  const agents = Object.fromEntries(agentStatus);
  const values = Object.values(agents);
  res.json({ timestamp: new Date().toISOString(), summary: { total: values.length, ok: values.filter(a => a.status === 'ok').length, degraded: values.filter(a => a.status === 'degraded').length, down: values.filter(a => a.status === 'down').length }, agents });
});

app.get('/', (req, res) => {
  const agents = Object.values(Object.fromEntries(agentStatus));
  res.send(`<!DOCTYPE html><html><head><title>Fleet Heartbeat</title><meta charset="utf-8"><meta http-equiv="refresh" content="30"><style>body{font-family:system-ui;padding:20px;background:#1a1a1a;color:#eee}h1{margin-bottom:5px}.summary{display:flex;gap:20px;margin-bottom:20px}.stat{padding:10px 20px;border-radius:8px}.stat.ok{background:#2ea043}.stat.degraded{background:#d29922}.stat.down{background:#f85149}table{width:100%;border-collapse:collapse}th,td{padding:10px;text-align:left;border-bottom:1px solid #333}.status-ok{color:#2ea043}.status-degraded{color:#d29922}.status-down{color:#f85149}.latency{font-family:monospace}</style></head><body><h1>🫀 Fleet Heartbeat</h1><p style="color:#888;margin-bottom:20px">Last updated: ${new Date().toLocaleString()}</p><div class="summary"><div class="stat ok">✅ ${agents.filter(a => a.status === 'ok').length} Online</div><div class="stat degraded">⚠️ ${agents.filter(a => a.status === 'degraded').length} Degraded</div><div class="stat down">🔴 ${agents.filter(a => a.status === 'down').length} Down</div></div><table><thead><tr><th>Agent</th><th>Status</th><th>Latency</th><th>Last Seen</th></tr></thead><tbody>${agents.map(a => `<tr><td><strong>${a.name}</strong><br><small>${a.host}:${a.port}</small></td><td class="status-${a.status}">${a.status.toUpperCase()}</td><td class="latency">${a.latency || '-'}ms</td><td>${a.lastSeen ? new Date(a.lastSeen).toLocaleTimeString() : 'Never'}</td></tr>`).join('')}</tbody></table></body></html>`);
});

app.listen(3001, '0.0.0.0', () => console.log('Heartbeat on :3001'));

cron.schedule('*/30 * * * * *', async () => {
  const results = await checkAll();
  const changes = results.filter(r => r.changed);
  if (changes.length > 0) {
    const msg = changes.map(r => `${r.status === 'ok' ? '✅' : '🔴'} **${r.name}** ${r.status}`).join('\n');
    console.log(msg);
    sendWebhook(msg);
  }
});

checkAll();
EOFJS

# Install dependencies
cd /opt/heartbeat-collector
npm install --production

# Create .env
touch .env

# Systemd service
sudo tee /etc/systemd/system/$SERVICE_NAME.service > /dev/null << 'EOF'
[Unit]
Description=Agent Fleet Heartbeat Collector
After=network.target

[Service]
Type=simple
User=newell
WorkingDirectory=/opt/heartbeat-collector
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable $SERVICE_NAME
sudo systemctl start $SERVICE_NAME
sudo systemctl status $SERVICE_NAME --no-pager
ENDSSH

echo "Deployed! Dashboard: http://$(echo $HOST | cut -d@ -f2):3001"
echo "Add Discord webhook: ssh $HOST 'echo WEBHOOK_URL=https://... | sudo tee -a /opt/heartbeat-collector/.env && sudo systemctl restart heartbeat-collector'"
