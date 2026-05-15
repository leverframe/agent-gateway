/**
 * Agent Client
 * HTTP client for communicating with individual agents
 */

export default class AgentClient {
  constructor(config) {
    this.config = config;
    this.baseUrl = `http://${config.host}:${config.port}`;
    this.lastCheck = null;
    this.healthy = false;
  }

  async isHealthy() {
    try {
      const response = await fetch(`${this.baseUrl}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      this.healthy = response.ok;
      this.lastCheck = new Date();
      return this.healthy;
    } catch {
      this.healthy = false;
      this.lastCheck = new Date();
      return false;
    }
  }

  async process(message) {
    const response = await fetch(`${this.baseUrl}/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(30000),
    });

    if (!response.ok) {
      throw new Error(`Agent returned ${response.status}: ${response.statusText}`);
    }

    return await response.json();
  }
}
