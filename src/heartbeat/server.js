import cron from 'node-cron';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// STATIC PORT MAP from systemd --port flags (source of truth)
const AGENTS = [
  // userve1 (100.116.218.123)
  { name: 'Darlene', host: '100.116.218.123', port: 18789 },
  { name: 'Donna', host: '100.116.218.123', port: 18792 },
  { name: 'Kate', host: '100.116.218.123', port: 18790 },
  { name: 'Scully', host: '100.116.218.123', port: 18791 },
  { name: 'Trinity', host: '100.116.218.123', port: 18795 },
  // userve2 (100.115.150.19)
  { name: 'Angela', host: '100.115.150.19', port: 18789 },
  { name: 'Cameron', host: '100.115.150.19', port: 18790 },
  { name: 'CJ', host: '100.115.150.19', port: 18794 },
  { name: 'Ada', host: '100.115.150.19', port: 18792 },
  { name: 'Lucy', host: '100.115.150.19', port: 18793 },
  // uservem3 (100.115.19.121)
  { name: 'Andy', host: '100.115.19.121', port: 18789 },
  { name: 'Jessica', host: '100.115.19.121', port: 18790 },
  { name: 'Peggy', host: '100.115.19.121', port: 18792 },
  { name: 'Wendy', host: '100.115.19.121', port: 18791 },
  // uservem4 (100.96.24.76)
  { name: 'Clifford', host: '100.96.24.76', port: 18797 },
];

const agentStatus = new Map();
AGENTS.forEach(a => agentStatus.set(a.name, { ...a, status: 'unknown', lastSeen: null, consecutiveFails: 0, latency: 0, ram: null, cpu: null }));

async function pingAgent(agent) {
  const start = Date.now();
  try {
    const res = await fetch(`http://${agent.host}:${agent.port}/health`, { signal: AbortSignal.timeout(3000) });
    const data = await res.json();
    return {
      status: data.ok ? 'ok' : 'degraded',
      latency: Date.now() - start,
      ram: data.memory_used_mb || data.ram || null,
      cpu: data.cpu_percent || data.cpu || null,
      details: data
    };
  } catch {
    return { status: 'down', latency: 3000, ram: null, cpu: null };
  }
}

async function checkAll() {
  const results = [];
  for (const [name, state] of agentStatus) {
    const result = await pingAgent(state);
    const prev = state.status;
    agentStatus.set(name, {
      ...state,
      ...result,
      lastCheck: new Date().toISOString(),
      lastSeen: result.status === 'ok' ? new Date().toISOString() : state.lastSeen,
      consecutiveFails: result.status === 'ok' ? 0 : state.consecutiveFails + 1,
      ramHistory: state.status === 'ok' ? [...(state.ramHistory || []).slice(-9), result.ram] : (state.ramHistory || []),
      cpuHistory: state.status === 'ok' ? [...(state.cpuHistory || []).slice(-9), result.cpu] : (state.cpuHistory || []),
      latencyHistory: state.status === 'ok' ? [...(state.latencyHistory || []).slice(-9), result.latency] : (state.latencyHistory || [])
    });
    results.push({ name, ...result, prev, changed: prev !== result.status });
  }
  return results;
}

function sendWebhook(msg) {
  if (!process.env.WEBHOOK_URL) return;
  fetch(process.env.WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: msg }) }).catch(() => {});
}

const app = express();
// Serve static files from public directory
app.use(express.static(path.join(__dirname, '../../public')));
app.get('/api/status', async (req, res) => {
  const agents = Object.fromEntries(agentStatus);
  const values = Object.values(agents);
  const avgRam = values.filter(a => a.ram).reduce((s, a) => s + a.ram, 0) / values.filter(a => a.ram).length || 0;
  const avgCpu = values.filter(a => a.cpu != null).reduce((s, a) => s + a.cpu, 0) / values.filter(a => a.cpu != null).length || 0;
  const avgLatency = values.filter(a => a.latency).reduce((s, a) => s + a.latency, 0) / values.filter(a => a.latency).length || 0;
  res.json({
    timestamp: new Date().toISOString(),
    summary: {
      total: values.length,
      ok: values.filter(a => a.status === 'ok').length,
      degraded: values.filter(a => a.status === 'degraded').length,
      down: values.filter(a => a.status === 'down').length,
      avgRam: Math.round(avgRam),
      avgCpu: avgCpu.toFixed(1),
      avgLatency: Math.round(avgLatency)
    },
    agents
  });
});

// Enhanced HTML dashboard with RAM, CPU, latency charts
function renderDashboard(agents) {
  const avgRam = agents.filter(a => a.ram).reduce((s, a) => s + a.ram, 0) / agents.filter(a => a.ram).length || 0;
  const avgCpu = agents.filter(a => a.cpu != null).reduce((s, a) => s + a.cpu, 0) / agents.filter(a => a.cpu != null).length || 0;
  const avgLatency = agents.filter(a => a.latency).reduce((s, a) => s + a.latency, 0) / agents.filter(a => a.latency).length || 0;

  const sparkline = (values, max, color) => {
    if (!values || values.length < 2) return '<span class="no-data">-</span>';
    const width = 60;
    const height = 20;
    const points = values.map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - ((v || 0) / max) * height;
      return `${x},${y}`;
    }).join(' ');
    return `<svg width="${width}" height="${height}" class="sparkline"><polyline fill="none" stroke="${color}" stroke-width="2" points="${points}"/></svg>`;
  };

  const formatRam = (mb) => mb ? `${Math.round(mb)}MB` : '-';
  const formatCpu = (pct) => pct != null ? `${pct.toFixed(1)}%` : '-';
  const formatLatency = (ms) => ms ? `${ms}ms` : '-';

  return `<!DOCTYPE html>
<html><head>
<title>Fleet Heartbeat</title>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}
body{font-family:system-ui,-apple-system,sans-serif;padding:20px;background:#0d1117;color:#c9d1d9;margin:0}
h1{margin:0 0 5px;font-size:24px}
.subtitle{color:#8b949e;font-size:14px;margin-bottom:20px}
.summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-bottom:24px}
.stat{padding:16px;border-radius:8px;background:#161b22;border:1 solid #30363d}
.stat-label{font-size:12px;color:#8b949e;margin-bottom:4px}
.stat-value{font-size:24px;font-weight:600}
.stat.ok .stat-value{color:#3fb950}
.stat.degraded .stat-value{color:#d29922}
.stat.down .stat-value{color:#f85149}
table{width:100%;border-collapse:collapse;background:#161b22;border-radius:8px;overflow:hidden}
th,td{padding:12px;text-align:left;border-bottom:1px solid #30363d}
th{background:#21262d;font-weight:600;color:#8b949e;font-size:12px;text-transform:uppercase;letter-spacing:0.5px}
tr:last-child td{border-bottom:none}
.agent-name{font-weight:600;color:#c9d1d9}
.agent-host{font-size:11px;color:#8b949e}
.status-badge{display:inline-block;padding:4px 8px;border-radius:12px;font-size:11px;font-weight:600}
.status-ok{background:#1f6feb33;color:#58a6ff}
.status-degraded{background:#d2992233;color:#d29922}
.status-down{background:#f8514933;color:#f85149}
.metric-cell{font-family:monospace;font-size:13px}
.metric-good{color:#3fb950}
.metric-warn{color:#d29922}
.metric-crit{color:#f85149}
.sparkline{display:block;vertical-align:middle}
.no-data{color:#484f58;font-size:12px}
.trend-up{color:#f85149}
.trend-down{color:#3fb950}
.chart-bar{height:8px;background:#30363d;border-radius:4px;overflow:hidden;margin-top:4px}
.chart-fill{height:100%;transition:width 0.3s}
.fill-ram{background:#58a6ff}
.fill-cpu{background:#3fb950}
.fill-latency{background:#d29922}
@media(max-width:768px){
  table{font-size:12px}
  .summary{grid-template-columns:repeat(2,1fr)}
  th:nth-child(4),td:nth-child(4){display:none}
}
</style>
<script>
setTimeout(()=>location.reload(),30000);
async function refresh(){try{const r=await fetch('/api/status');const d=await r.json();document.getElementById('timestamp').textContent=new Date(d.timestamp).toLocaleString();updateAgents(d.agents);}catch{}}
function updateAgents(agents){for(const[name,a]of Object.entries(agents)){const row=document.getElementById('agent-'+name);if(!row)continue;row.querySelector('.status').className='status-badge status-'+a.status;row.querySelector('.status').textContent=a.status.toUpperCase();row.querySelector('.ram').textContent=formatMetric(a.ram,'MB');row.querySelector('.cpu').textContent=formatMetric(a.cpu,'%');row.querySelector('.latency').textContent=formatMetric(a.latency,'ms');updateBar(row,'ram-bar',a.ram,512);updateBar(row,'cpu-bar',a.cpu,100);updateBar(row,'latency-bar',a.latency,500);}}
function formatMetric(v,suffix){return v!=null?v+' '+suffix:'-';}
function updateBar(row,id,value,max){const el=row.getElementById(id);if(!el)return;const pct=Math.min(100,(value||0)/max*100);el.querySelector('.chart-fill').style.width=pct+'%';}
</script>
</head>
<body>
<h1>Fleet Heartbeat</h1>
<p class="subtitle">Last updated: <span id="timestamp">${new Date().toLocaleString()}</span> <small>(auto-refresh 30s)</small></p>
<div class="summary">
  <div class="stat ok"><div class="stat-label">Online</div><div class="stat-value">${agents.filter(a => a.status === 'ok').length}/${agents.length}</div></div>
  <div class="stat"><div class="stat-label">Avg RAM</div><div class="stat-value">${Math.round(avgRam)}MB</div></div>
  <div class="stat"><div class="stat-label">Avg CPU</div><div class="stat-value">${avgCpu.toFixed(1)}%</div></div>
  <div class="stat"><div class="stat-label">Avg Latency</div><div class="stat-value">${Math.round(avgLatency)}ms</div></div>
</div>
<table>
<thead>
<tr><th>Agent</th><th>Status</th><th>RAM</th><th>CPU</th><th>Response</th><th>Last Seen</th></tr>
</thead>
<tbody>
${agents.map(a => {
  const ramPct = a.ram ? Math.min(100, a.ram / 512 * 100) : 0;
  const cpuPct = a.cpu || 0;
  const latPct = a.latency ? Math.min(100, a.latency / 500 * 100) : 0;
  const ramClass = ramPct > 80 ? 'metric-crit' : ramPct > 60 ? 'metric-warn' : 'metric-good';
  const cpuClass = cpuPct > 80 ? 'metric-crit' : cpuPct > 60 ? 'metric-warn' : 'metric-good';
  const latClass = a.latency > 500 ? 'metric-crit' : a.latency > 200 ? 'metric-warn' : 'metric-good';
  return `<tr id="agent-${a.name}">
<td><span class="agent-name">${a.name}</span><br><span class="agent-host">${a.host}:${a.port}</span></td>
<td><span class="status-badge status-${a.status}">${a.status.toUpperCase()}</span></td>
<td class="metric-cell ${ramClass}">${formatRam(a.ram)}<div id="ram-bar" class="chart-bar"><div class="chart-fill fill-ram" style="width:${ramPct}%"></div></div></td>
<td class="metric-cell ${cpuClass}">${formatCpu(a.cpu)}<div id="cpu-bar" class="chart-bar"><div class="chart-fill fill-cpu" style="width:${cpuPct}%"></div></div></td>
<td class="metric-cell ${latClass}">${formatLatency(a.latency)}<div id="latency-bar" class="chart-bar"><div class="chart-fill fill-latency" style="width:${latPct}%"></div></div></td>
<td style="font-size:12px;color:#8b949e">${a.lastSeen ? new Date(a.lastSeen).toLocaleTimeString() : 'Never'}</td>
</tr>`;
}).join('')}
</tbody>
</table>
</body>
</html>`;
}

app.get('/', (req, res) => {
  const agents = Object.values(Object.fromEntries(agentStatus));
  res.send(renderDashboard(agents));
});

// Route to standalone dashboard
app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, '../../public/dashboard.html'));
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

checkAll().then(() => console.log('Initial check complete'));
