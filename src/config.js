/**
 * Gateway Configuration
 * Loaded from environment variables
 */

export default {
  // Gateway
  port: parseInt(process.env.GATEWAY_PORT || '3000'),
  host: process.env.GATEWAY_HOST || '0.0.0.0', // Bind to all interfaces on Tailscale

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

  // Agents Fleet (ports are adapter ports: OpenClaw port + 1000)
  agents: [
    { name: 'angela', host: '100.115.150.19', port: 19790 },
    { name: 'cameron', host: '100.115.150.19', port: 19793 },
    { name: 'lucy', host: '100.115.150.19', port: 19792 },
    { name: 'rooney', host: '100.115.150.19', port: 19791 },
    { name: 'darlene', host: '100.116.218.123', port: 19790 },
    { name: 'donna', host: '100.116.218.123', port: 19791 },
    { name: 'kate', host: '100.116.218.123', port: 19792 },
    { name: 'miranda', host: '100.116.218.123', port: 19793 },
    { name: 'andy', host: '100.115.19.121', port: 19891 },
    { name: 'jessica', host: '100.115.19.121', port: 19892 },
    { name: 'peggy', host: '100.115.19.121', port: 19894 },
    { name: 'wendy', host: '100.115.19.121', port: 19893 },
    { name: 'clifford', host: '100.96.24.76', port: 19897 },
  ],

  // Routing
  routing: {
    defaultAgent: 'peggy',
    mentionPrefix: '@',
  },
};
