/**
 * Gateway Configuration
 * Loaded from environment variables. Agent fleets are supplied by the
 * operator via AGENTS_JSON / agents.json (gateway routing) and
 * HEARTBEAT_AGENTS_JSON / heartbeat-agents.json (heartbeat monitoring) —
 * no machine topology is hardcoded here. See *.example.json.
 */

import fs from 'node:fs';

export function loadAgentList(envVar, filePath) {
  const raw = process.env[envVar];
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch (err) {
      console.warn(`[config] ${envVar} is not valid JSON (${err.message}); falling back to ${filePath}`);
    }
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return [];
  }
}

export default {
  // Gateway
  port: parseInt(process.env.GATEWAY_PORT || '3000'),
  host: process.env.GATEWAY_HOST || '0.0.0.0',

  // Shared test mode: echoes messages instead of routing to agents.
  // GATEWAY_TEST_MODE supersedes the legacy DISCORD_TEST_MODE; both default ON.
  gateway: {
    testMode: (process.env.GATEWAY_TEST_MODE ?? process.env.DISCORD_TEST_MODE) !== '0',
  },

  // Discord
  discord: {
    token: process.env.DISCORD_BOT_TOKEN,
    clientId: process.env.DISCORD_CLIENT_ID,
    guildId: process.env.DISCORD_GUILD_ID,
    // Test mode echoes every message back and skips agent routing (the
    // pre-existing short-circuit behavior). Set DISCORD_TEST_MODE=0 to route.
    testMode: process.env.DISCORD_TEST_MODE !== '0',
  },

  // Restart safety
  journalPath: process.env.JOURNAL_PATH || 'data/message-journal.jsonl',
  drainTimeoutMs: parseInt(process.env.DRAIN_TIMEOUT_MS || '10000', 10),
  // Optional webhook notified at boot when a previous run lost messages
  // mid-turn. Supports Discord webhook URLs (JSON) and ntfy (plain body).
  alertWebhookUrl: process.env.ALERT_WEBHOOK_URL || '',

  // Agent fleet for message routing. Each entry: { name, host, port }.
  // Supply via AGENTS_JSON (inline JSON, good for Docker) or agents.json
  // (file, good for bare-metal runs).
  agents: loadAgentList('AGENTS_JSON', 'agents.json'),

  // Agent fleet for the heartbeat monitor ({ name, host, port } pointing at
  // each agent's /health endpoint).
  heartbeatAgents: loadAgentList('HEARTBEAT_AGENTS_JSON', 'heartbeat-agents.json'),

  // Routing
  routing: {
    defaultAgent: process.env.DEFAULT_AGENT || '',
    mentionPrefix: '@',
  },
};
