/**
 * Gateway Core
 * Orchestrates platform plugins and routes messages to agents
 */

import express from 'express';
import DiscordPlugin from '../plugins/DiscordPlugin.js';
import Router from '../router/Router.js';

export default class Gateway {
  constructor(config) {
    this.config = config;
    this.app = express();
    this.plugins = new Map();
    this.router = new Router(config);
    this.server = null;
  }

  async start() {
    // Health check endpoint
    this.app.get('/health', (req, res) => {
      const agents = this.router.getAgentStatus();
      res.json({
        status: 'ok',
        plugins: Array.from(this.plugins.keys()),
        agents,
      });
    });

    // Debug endpoint - show recent messages
    this.app.get('/debug', (req, res) => {
      res.json({
        messageCount: this.router.messageCount || 0,
        lastMessage: this.router.lastMessage || null,
      });
    });

    // Start HTTP server
    this.server = this.app.listen(this.config.port, this.config.host, () => {
      console.log(`Gateway HTTP server listening on ${this.config.host}:${this.config.port}`);
    });

    // Initialize plugins
    await this._initPlugins();

    console.log('Gateway started successfully');
  }

  async _initPlugins() {
    // Discord Plugin
    if (this.config.discord?.token) {
      const discord = new DiscordPlugin(this.config.discord, this.router);
      await discord.start();
      this.plugins.set('discord', discord);
      console.log('Discord plugin started');
    }

    // Future plugins: Slack, Telegram, API
    // Each plugin gets Router instance for sending messages
  }

  async shutdown() {
    console.log('Shutting down gateway...');

    // Stop all plugins
    for (const [name, plugin] of this.plugins) {
      await plugin.stop();
      console.log(`${name} plugin stopped`);
    }

    // Close HTTP server
    if (this.server) {
      this.server.close();
    }

    console.log('Gateway shutdown complete');
  }
}
