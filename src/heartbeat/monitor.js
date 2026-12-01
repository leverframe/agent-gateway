import fs from 'fs';

import config from '../config.js';

// Fleet map from HEARTBEAT_AGENTS_JSON / heartbeat-agents.json
export const HEARTBEAT_AGENTS = config.heartbeatAgents;
if (HEARTBEAT_AGENTS.length === 0) {
  console.warn(
    '[heartbeat] No agents configured. Set HEARTBEAT_AGENTS_JSON or create ' +
    'heartbeat-agents.json (see heartbeat-agents.example.json).'
  );
}

export function buildAgentStatus(agents) {
  const agentStatus = new Map();
  agents.forEach(a => agentStatus.set(a.name, { ...a, status: 'unknown', lastSeen: null, consecutiveFails: 0, latency: 0, ram: null, cpu: null }));
  return agentStatus;
}

export const agentStatus = buildAgentStatus(HEARTBEAT_AGENTS);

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

export async function checkAll() {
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

export function sendWebhook(msg) {
  const url = process.env.HEARTBEAT_WEBHOOK_URL || process.env.WEBHOOK_URL;
  if (!url) return;
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: msg }) }).catch(() => {});
}

const dotsMtime = new Map(); // path -> mtimeMs

/** Merge data/dots.json entries into the check set. Static agents win on name. */
export function mergeDots(agentStatusMap, dotsPath = process.env.DOTS_PATH || 'data/dots.json') {
  let mtime;
  try {
    mtime = fs.statSync(dotsPath).mtimeMs;
  } catch {
    return;
  }
  if (dotsMtime.get(dotsPath) === mtime) return; // unchanged → no re-read
  dotsMtime.set(dotsPath, mtime);
  let dots;
  try {
    dots = JSON.parse(fs.readFileSync(dotsPath, 'utf8')).dots ?? [];
  } catch {
    return; // corrupt mid-write: skip this tick (atomic rename makes it transient)
  }
  for (const d of dots) {
    if (d.state === 'stopped' || d.state === 'crashed') continue;
    const existing = agentStatusMap.get(d.name);
    if (existing && !existing.dot) continue; // static agent wins
    if (existing) {
      existing.host = d.host;
      existing.port = d.port;
      existing.dot = { id: d.id, restarts: d.restarts };
    } else {
      agentStatusMap.set(d.name, {
        name: d.name, host: d.host, port: d.port, dot: { id: d.id, restarts: d.restarts },
        status: 'unknown', lastSeen: null, consecutiveFails: 0, latency: 0, ram: null, cpu: null,
      });
    }
  }
}
