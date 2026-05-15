/**
 * Heartbeat Collector
 * Pings OpenClaw agents directly via their /health endpoint
 * Enhanced with RAM, CPU, and response time tracking
 */

import cron from 'node-cron';

const CHECK_INTERVAL = '*/30 * * * * *'; // Every 30 seconds
const TIMEOUT = 3000; // 3s timeout per agent

// OpenClaw agent fleet (direct ports, no adapters needed)
const AGENTS = [
  // userve1 (100.116.218.123)
  { name: 'Darlene', host: '100.116.218.123', port: 18789 },
  { name: 'Donna', host: '100.116.218.123', port: 18790 },
  { name: 'Kate', host: '100.116.218.123', port: 18791 },
  { name: 'Scully', host: '100.116.218.123', port: 18792 },
  { name: 'Trinity', host: '100.116.218.123', port: 18795 },

  // userve2 (100.115.150.19)
  { name: 'Angela', host: '100.115.150.19', port: 18789 },
  { name: 'Cameron', host: '100.115.150.19', port: 18793 },
  { name: 'CJ', host: '100.115.150.19', port: 18790 },
  { name: 'Ada', host: '100.115.150.19', port: 18791 },
  { name: 'Lucy', host: '100.115.150.19', port: 18792 },
  { name: 'Rooney', host: '100.115.150.19', port: 18794 },

  // uservem3 (100.115.19.121)
  { name: 'Andy', host: '100.115.19.121', port: 18789 },
  { name: 'Jessica', host: '100.115.19.121', port: 18790 },
  { name: 'Peggy', host: '100.115.19.121', port: 18791 },
  { name: 'Wendy', host: '100.115.19.121', port: 18792 },

  // uservem4 (100.96.24.76)
  { name: 'Clifford', host: '100.96.24.76', port: 18797 },
];

// Agent status tracking with history
const agentStatus = new Map();
AGENTS.forEach(agent => {
  agentStatus.set(agent.name, {
    ...agent,
    status: 'unknown',
    lastSeen: null,
    lastCheck: null,
    consecutiveFails: 0,
    latency: 0,
    ram: null,
    cpu: null,
    ramHistory: [],
    cpuHistory: [],
    latencyHistory: [],
  });
});

/**
 * Ping a single agent's OpenClaw /health endpoint
 * Extracts RAM, CPU, and response time metrics
 */
async function pingAgent(agent) {
  const start = Date.now();
  try {
    const response = await fetch(`http://${agent.host}:${agent.port}/health`, {
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const data = await response.json();
    return {
      status: data.ok ? 'ok' : 'degraded',
      latency: Date.now() - start,
      ram: data.memory_used_mb || data.ram || null,
      cpu: data.cpu_percent || data.cpu || null,
      details: data,
    };
  } catch (error) {
    return {
      status: 'down',
      latency: TIMEOUT,
      ram: null,
      cpu: null,
      error: error.message,
    };
  }
}

/**
 * Check all agents and update history
 */
async function checkAllAgents() {
  const results = [];
  const timestamp = new Date().toISOString();

  for (const [name, state] of agentStatus) {
    const result = await pingAgent(state);
    const prevStatus = state.status;

    // Update with history (keep last 10 data points)
    const newRamHistory = result.status === 'ok' ? [...(state.ramHistory || []).slice(-9), result.ram].filter(v => v != null) : (state.ramHistory || []);
    const newCpuHistory = result.status === 'ok' ? [...(state.cpuHistory || []).slice(-9), result.cpu].filter(v => v != null) : (state.cpuHistory || []);
    const newLatencyHistory = result.status === 'ok' ? [...(state.latencyHistory || []).slice(-9), result.latency].filter(v => v != null) : (state.latencyHistory || []);

    agentStatus.set(name, {
      ...state,
      status: result.status,
      lastCheck: timestamp,
      lastSeen: result.status === 'ok' ? timestamp : state.lastSeen,
      consecutiveFails: result.status === 'ok' ? 0 : state.consecutiveFails + 1,
      latency: result.latency,
      ram: result.ram,
      cpu: result.cpu,
      ramHistory: newRamHistory,
      cpuHistory: newCpuHistory,
      latencyHistory: newLatencyHistory,
    });

    results.push({
      name,
      ...result,
      stateChanged: prevStatus !== result.status,
    });
  }

  return results;
}

/**
 * Format status for Discord with resource alerts
 */
function formatDiscordMessage(results) {
  const ok = results.filter(r => r.status === 'ok');
  const degraded = results.filter(r => r.status === 'degraded');
  const down = results.filter(r => r.status === 'down');
  const changes = results.filter(r => r.stateChanged);

  // Check for resource warnings
  const highRam = results.filter(r => r.ram && r.ram > 400);
  const highCpu = results.filter(r => r.cpu && r.cpu > 80);

  let lines = [`**Heartbeat** ${new Date().toLocaleTimeString()}`];

  // Status changes
  if (changes.length > 0) {
    lines.push('');
    changes.forEach(r => {
      if (r.status === 'ok' && r.stateChanged) {
        lines.push(`✅ **${r.name}** recovered (${r.latency}ms)`);
      } else if (r.status === 'down') {
        lines.push(`🔴 **${r.name}** DOWN ${r.error ? `- ${r.error}` : ''}`);
      } else if (r.status === 'degraded') {
        lines.push(`⚠️ **${r.name}** degraded`);
      }
    });
  }

  // Resource warnings
  if (highRam.length > 0 || highCpu.length > 0) {
    lines.push('');
    lines.push('**Resource Warnings:**');
    highRam.forEach(r => lines.push(`  💾 **${r.name}** ${r.ram}MB RAM`));
    highCpu.forEach(r => lines.push(`  ⚡ **${r.name}** ${r.cpu}% CPU`));
  }

  // Summary line with averages
  const avgRam = ok.filter(r => r.ram).reduce((s, r) => s + r.ram, 0) / ok.filter(r => r.ram).length || 0;
  const avgCpu = ok.filter(r => r.cpu != null).reduce((s, r) => s + r.cpu, 0) / ok.filter(r => r.cpu != null).length || 0;
  lines.push('');
  lines.push(`Online: ${ok.length}/${results.length} | Avg: ${Math.round(avgRam)}MB RAM, ${avgCpu.toFixed(1)}% CPU`);

  return lines.join('\n');
}

/**
 * Send to Discord webhook (if configured)
 */
async function sendDiscordAlert(message) {
  if (!process.env.HEARTBEAT_WEBHOOK_URL) return;

  try {
    await fetch(process.env.HEARTBEAT_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: message }),
    });
  } catch (error) {
    console.error('Failed to send heartbeat webhook:', error.message);
  }
}

/**
 * Main heartbeat loop
 */
function start() {
  console.log(`Heartbeat collector started - checking ${agentStatus.size} agents`);

  // Initial check
  checkAllAgents().then(results => {
    console.log(formatDiscordMessage(results));
  });

  // Scheduled checks
  cron.schedule(CHECK_INTERVAL, async () => {
    const results = await checkAllAgents();
    const message = formatDiscordMessage(results);

    // Only send on changes or every 5 minutes
    const hasChanges = results.some(r => r.stateChanged);
    const hasWarnings = results.some(r => (r.ram && r.ram > 400) || (r.cpu && r.cpu > 80));
    const shouldReport = hasChanges || hasWarnings || Date.now() % 300000 < 30000;

    if (shouldReport) {
      console.log(message);
      await sendDiscordAlert(message);
    }
  });

  // Status API with enhanced metrics
  return {
    getStatus: () => {
      const agents = Object.fromEntries(agentStatus);
      const values = Object.values(agents);
      const avgRam = values.filter(a => a.ram).reduce((s, a) => s + a.ram, 0) / values.filter(a => a.ram).length || 0;
      const avgCpu = values.filter(a => a.cpu != null).reduce((s, a) => s + a.cpu, 0) / values.filter(a => a.cpu != null).length || 0;
      const avgLatency = values.filter(a => a.latency).reduce((s, a) => s + a.latency, 0) / values.filter(a => a.latency).length || 0;

      return {
        timestamp: new Date().toISOString(),
        summary: {
          total: values.length,
          ok: values.filter(a => a.status === 'ok').length,
          degraded: values.filter(a => a.status === 'degraded').length,
          down: values.filter(a => a.status === 'down').length,
          avgRam: Math.round(avgRam),
          avgCpu: avgCpu.toFixed(1),
          avgLatency: Math.round(avgLatency),
        },
        agents,
      };
    },
    checkNow: checkAllAgents,
  };
}

export default { start };
