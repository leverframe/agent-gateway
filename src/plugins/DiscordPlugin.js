/**
 * Discord Platform Plugin
 * Receives messages from Discord and forwards to router
 */

import { Client, GatewayIntentBits } from 'discord.js';

export default class DiscordPlugin {
  constructor(config, router) {
    this.config = config;
    this.router = router;
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.MessageContent,
      ],
    });

    this._setupHandlers();
  }

  _setupHandlers() {
    this.client.once('ready', () => {
      console.log(`Discord bot logged in as ${this.client.user.tag}`);
      console.log(`[Discord] Bot is in ${this.client.guilds.cache.size} guilds`);
    });

    // Log ALL events for debugging
    this.client.on('debug', (info) => console.log(`[Discord Debug]: ${info}`));
    this.client.on('warn', (info) => console.log(`[Discord Warn]: ${info}`));
    this.client.on('error', (err) => console.error(`[Discord Error]:`, err));

    // Log raw events
    this.client.on('raw', (event) => {
      if (event.t === 'MESSAGE_CREATE' || event.t === 'MESSAGE_UPDATE') {
        console.log(`[Discord RAW] ${event.t} event received`);
      }
    });

    this.client.on('messageCreate', async (message) => {
      console.log(`[Discord] MSG from ${message.author.username}: ${message.content}`);

      // SIMPLE TEST: Just reply to every message
      if (message.author.bot) return;

      try {
        await message.reply(`👋 Gateway received: ${message.content}`);
      } catch (e) {
        console.error('Reply error:', e.message);
      }

      return; // Stop here for testing

      // Extract agent target from message
      const target = this._parseTarget(message);

      console.log(`[Discord] Target agent: ${target}`);

      // Send to router
      await this.router.routeMessage({
        platform: 'discord',
        source: {
          guildId: message.guildId,
          channelId: message.channelId,
          userId: message.author.id,
          username: message.author.username,
          messageId: message.id,
        },
        target,
        content: message.content,
        reply: async (content) => {
          await message.channel.send(content);
        },
      });
    });
  }

  _parseTarget(message) {
    const { mentionPrefix, defaultAgent } = this.router.config.routing;

    // Check for plain @agent format (e.g., "@lucy hello")
    const textMatch = message.content.match(new RegExp(`^${mentionPrefix}(\\w+)`, 'i'));
    if (textMatch) {
      return textMatch[1].toLowerCase();
    }

    // Check for Discord user mention (<@USER_ID>)
    const mentionMatch = message.content.match(/<@!?(\d+)>/);
    if (mentionMatch) {
      // Try to resolve user to agent name
      const mentionedUser = message.mentions.users.get(mentionMatch[1]);
      if (mentionedUser) {
        const username = mentionedUser.username.toLowerCase();
        // Map Discord username to agent name
        const agentMap = {
          'lucy': 'lucy',
          'angela': 'angela',
          'cameron': 'cameron',
          'rooney': 'rooney',
          'peggy': 'peggy',
          'darlene': 'darlene',
          'donna': 'donna',
          'kate': 'kate',
          'miranda': 'miranda',
          'wendy': 'wendy',
          'andy': 'andy',
          'jessica': 'jessica',
          'clifford': 'clifford',
        };
        if (agentMap[username]) {
          return agentMap[username];
        }
      }
    }

    // Default agent
    return defaultAgent;
  }

  async start() {
    await this.client.login(this.config.token);
  }

  async stop() {
    this.client.destroy();
  }
}
