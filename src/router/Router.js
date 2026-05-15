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

    // Initialize agent clients
    for (const agentConfig of config.agents) {
      const client = new AgentClient(agentConfig);
      this.agents.set(agentConfig.name, client);
    }
  }

  async routeMessage(message) {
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
