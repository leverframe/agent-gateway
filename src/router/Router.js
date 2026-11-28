/**
 * Message Router
 * Determines which agent handles each message and forwards it
 */

import AgentClient from '../agent/AgentClient.js';

export default class Router {
  constructor(config) {
    this.config = config;
    this.agents = new Map();
    this.messageCount = 0;
    this.lastMessage = null;
    /** Promises for messages currently being routed, for drain-on-shutdown. */
    this.inFlight = new Set();

    // Initialize agent clients
    for (const agentConfig of config.agents) {
      const client = new AgentClient(agentConfig);
      this.agents.set(agentConfig.name, client);
    }

    // Resolve the default agent: the configured one if registered, else the
    // first registered agent, else null (fleet empty / unconfigured).
    const configured = config.routing?.defaultAgent;
    this.defaultAgent = configured && this.agents.has(configured)
      ? configured
      : (config.agents[0]?.name ?? null);
  }

  async routeMessage(message) {
    const p = this._route(message);
    this.inFlight.add(p);
    // Detached cleanup: remove from the set when settled and keep the
    // rejection "handled" from Node's perspective — the real caller awaits
    // p inside its own try/catch.
    p.finally(() => this.inFlight.delete(p)).catch(() => {});
    return p;
  }

  /**
   * Wait for in-flight messages to finish so a restart does not kill
   * turns mid-flight. Returns the number still in flight when the
   * timeout expired (0 = fully drained).
   */
  async drain(timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (this.inFlight.size > 0 && Date.now() < deadline) {
      console.log(`[Router] Draining ${this.inFlight.size} in-flight message(s)...`);
      await Promise.race([
        Promise.allSettled([...this.inFlight]),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);
    }
    return this.inFlight.size;
  }

  async _route(message) {
    this.messageCount++;
    this.lastMessage = {
      target: message.target,
      content: message.content.substring(0, 100),
      timestamp: new Date().toISOString(),
    };

    const { target, content, reply } = message;
    const agent = this.agents.get(target);

    if (!agent) {
      await reply(`Agent "${target}" not found. Available agents: ${Array.from(this.agents.keys()).join(', ')}`);
      return;
    }

    if (!agent.isHealthy()) {
      await reply(`Agent "${target}" is offline. Try again later.`);
      return;
    }

    try {
      const response = await agent.process({
        platform: message.platform,
        source: message.source,
        content: content.replace(new RegExp(`^@${target}\\s*`), ''), // Strip @mention
      });

      await reply(response.content);
    } catch (error) {
      console.error(`Error routing to ${target}:`, error.message);
      await reply(`Error communicating with agent: ${error.message}`);
    }
  }

  getAgentStatus() {
    return Array.from(this.agents.entries()).map(([name, client]) => ({
      name,
      healthy: client.isHealthy(),
      host: client.config.host,
      port: client.config.port,
    }));
  }
}
