/**
 * Gateway Core
 * Orchestrates platform plugins and routes messages to agents
 */

import express from 'express';
import DiscordPlugin from '../plugins/DiscordPlugin.js';
import Router from '../router/Router.js';
import MessageJournal from './journal.js';
import DotStore from '../dot/store.js';
import DotSupervisor from '../dot/supervisor.js';
import { mountDots } from '../dot/api.js';

// Plugin registry: platform adapters added here (X, Telegram, Slack...).
// enabled(config) gates on config presence; create() builds the plugin.
const PLUGIN_DEFS = [
  {
    name: 'discord',
    enabled: (config) => Boolean(config.discord?.token),
    create: (config, router, journal) =>
      new DiscordPlugin({ ...config.discord, testMode: config.gateway.testMode }, router, journal),
  },
];

export default class Gateway {
  constructor(config) {
    this.config = config;
    this.app = express();
    this.plugins = new Map();
    this.router = new Router(config);
    this.journal = new MessageJournal(config.journalPath);
    // Dot primitive: state + supervisor are gateway-lifecycle pieces.
    this.store = new DotStore(config.dotStorePath || 'data/dots.json');
    this.supervisor = new DotSupervisor(this.store, {
      logsDir: config.dotLogsDir || 'data/logs',
    });
    this.server = null;
  }

  async start() {
    // JSON body parser — the /dots API depends on it; without it POST bodies
    // never reach handlers as objects.
    this.app.use(express.json());

    // Restart safety: load the journal first, then report any messages a
    // previous run accepted but never finished — these are the turns that
    // used to disappear silently on a restart.
    this.journal.load();
    await this._reportInterrupted();

    // Health check endpoint
    this.app.get('/health', (req, res) => {
      const agents = this.router.getAgentStatus();
      res.json({
        status: 'ok',
        plugins: Array.from(this.plugins.keys()),
        agents,
        journal: this.journal.stats(),
        dots: this.supervisor.summary(),
      });
    });

    // Debug endpoint - show recent messages
    this.app.get('/debug', (req, res) => {
      res.json({
        messageCount: this.router.messageCount || 0,
        lastMessage: this.router.lastMessage || null,
        inFlight: this.router.inFlight.size,
        interruptedLastRun: this.journal.interrupted.map((e) => ({
          id: e.id,
          meta: e.meta,
          ts: new Date(e.ts).toISOString(),
        })),
      });
    });

    this.store.load();
    mountDots(this.app, this.supervisor);

    // Start HTTP server
    this.server = this.app.listen(this.config.port, this.config.host, () => {
      console.log(`Gateway HTTP server listening on ${this.config.host}:${this.config.port}`);
    });

    // Orphan sweep before plugins: revive/adopt dots from a hard-killed run.
    await this.supervisor.boot();

    // Initialize plugins
    await this._initPlugins();

    console.log('Gateway started successfully');
  }

  async _initPlugins() {
    for (const def of PLUGIN_DEFS) {
      if (!def.enabled(this.config)) continue;
      const plugin = def.create(this.config, this.router, this.journal);
      try {
        await plugin.start();
        this.plugins.set(def.name, plugin);
        console.log(`${def.name} plugin started`);
      } catch (err) {
        // A failing plugin (bad token, platform outage at boot) must not
        // take the whole gateway down — that turns one bad boot into a
        // restart loop with no working /health to observe it with.
        console.error(`${def.name} plugin failed to start: ${err.message} — continuing without it`);
      }
    }
  }

  /**
   * Surface messages lost to a previous gateway run: prominent log line,
   * /debug exposure, and an optional webhook so the user finds out their
   * message was dropped instead of wondering why the agent never replied.
   */
  async _reportInterrupted() {
    const interrupted = this.journal.interrupted;
    if (interrupted.length === 0) return;

    console.warn('==========================================================');
    console.warn(`[Journal] ${interrupted.length} message(s) were interrupted by the previous gateway run and never completed:`);
    for (const e of interrupted) {
      console.warn(
        `[Journal]   ${new Date(e.ts).toISOString()} ${e.meta?.username ?? 'unknown'}: "${e.meta?.content ?? ''}"`
      );
    }
    console.warn('[Journal] These senders were never answered. Follow up if needed.');
    console.warn('==========================================================');

    const url = this.config.alertWebhookUrl;
    if (!url) return;
    try {
      const text =
        `agent-gateway restarted with ${interrupted.length} interrupted message(s):\n` +
        interrupted
          .map((e) => `- ${new Date(e.ts).toISOString()} ${e.meta?.username ?? 'unknown'}: "${e.meta?.content ?? ''}"`)
          .join('\n');
      const isDiscordWebhook = url.includes('discord.com/api/webhooks');
      await fetch(url, {
        method: 'POST',
        headers: isDiscordWebhook ? { 'Content-Type': 'application/json' } : { 'Content-Type': 'text/plain' },
        body: isDiscordWebhook ? JSON.stringify({ content: text }) : text,
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      console.warn('[Journal] Interrupted-message webhook failed:', err.message);
    }
  }

  async shutdown() {
    console.log('Shutting down gateway...');

    // Dots die before the drain — deliberate: dots are disjoint from router agents today.
    await this.supervisor.stopAll();

    // Drain in-flight messages first so a planned restart does not kill
    // turns mid-flight (unplanned crashes are covered by the journal).
    const remaining = await this.router.drain(this.config.drainTimeoutMs);
    if (remaining > 0) {
      console.warn(`[Router] ${remaining} message(s) still in flight after drain timeout — they will be reported as interrupted on next boot`);
    }

    // Stop all plugins
    for (const [name, plugin] of this.plugins) {
      await plugin.stop();
      console.log(`${name} plugin stopped`);
    }

    // Close HTTP server (closeAllConnections drops keep-alive sockets
    // that would otherwise hold server.close() open past the grace period)
    if (this.server) {
      this.server.close();
      if (typeof this.server.closeAllConnections === 'function') {
        this.server.closeAllConnections();
      }
    }

    console.log('Gateway shutdown complete');
  }
}
