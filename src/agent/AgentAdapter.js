/**
 * Agent Adapter
 * Small HTTP service that runs alongside each OpenClaw instance
 * Normalizes the interface for the Gateway
 *
 * Usage: node agent-adapter.js 18790 lucy
 */

import express from 'express';
import { Client, GatewayIntentBits } from 'discord.js';

const PORT = process.argv[2] || 18790;
const AGENT_NAME = process.argv[3] || 'agent';
const OPENCLAW_URL = `http://localhost:${PORT}`;
const ADAPTER_PORT = PORT + 1000; // e.g., 18790 → 19790

const app = express();
app.use(express.json());

// Discord client for direct agent communication
let discordClient = null;
let discordReady = false;

// Try to initialize Discord client from environment
if (process.env.DISCORD_TOKEN) {
  discordClient = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  discordClient.once('ready', () => {
    discordReady = true;
    console.log(`Adapter Discord client ready as ${discordClient.user.tag}`);
  });

  discordClient.login(process.env.DISCORD_TOKEN).catch(() => {
    console.log('Discord client failed to login - continuing without Discord');
  });
}

/**
 * Health check - pings OpenClaw gateway
 */
app.get('/health', async (req, res) => {
  try {
    const response = await fetch(`${OPENCLAW_URL}/`, {
      method: 'GET',
      signal: AbortSignal.timeout(2000),
    });
    res.json({
      status: response.ok ? 'ok' : 'degraded',
      openclaw: response.ok,
      discord: discordReady,
    });
  } catch {
    res.status(503).json({
      status: 'down',
      openclaw: false,
      discord: discordReady,
    });
  }
});

/**
 * Process message - route to OpenClaw
 */
app.post('/process', async (req, res) => {
  const { platform, source, content } = req.body;

  try {
    // Try OpenClaw's HTTP API first (if it exists)
    const openclawResponse = await fetch(`${OPENCLAW_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content }],
        stream: false,
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (openclawResponse.ok) {
      const data = await openclawResponse.json();
      return res.json({
        content: data.choices?.[0]?.message?.content || 'No response',
        platform,
      });
    }
  } catch (e) {
    console.log('OpenClaw HTTP API not available, falling back to Discord...');
  }

  // Fallback: Send via Discord (if we have client)
  if (discordReady && process.env.DISCORD_CHANNEL_ID) {
    try {
      const channel = await discordClient.channels.fetch(process.env.DISCORD_CHANNEL_ID);
      const sent = await channel.send(content);
      // Wait a bit for response
      await new Promise(resolve => setTimeout(resolve, 5000));
      // Note: This is a simplified fallback - real implementation would need
      // to listen for the bot's reply
      return res.json({
        content: 'Message sent via Discord (response polling not implemented)',
        platform,
      });
    } catch (discordError) {
      return res.status(500).json({
        error: 'Failed to send via Discord',
        details: discordError.message,
      });
    }
  }

  res.status(501).json({
    error: 'No communication method available',
    hint: 'Either enable OpenClaw HTTP API or provide Discord credentials',
  });
});

/**
 * Metadata endpoint
 */
app.get('/meta', (req, res) => {
  res.json({
    agent: AGENT_NAME,
    openclawUrl: OPENCLAW_URL,
    discord: discordReady,
  });
});

app.listen(ADAPTER_PORT, '0.0.0.0', () => {
  console.log(`Agent adapter for ${AGENT_NAME} listening on port ${ADAPTER_PORT}`);
  console.log(`Proxying to OpenClaw at ${OPENCLAW_URL}`);
});
