/**
 * Tests for config agent-list loading (env/file, no hardcoded fleet) and
 * Router default-agent resolution.
 * Run: node --test test/*.test.js
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { loadAgentList } from '../src/config.js';
import Router from '../src/router/Router.js';

beforeEach(() => {
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-gateway-config-')));
});

afterEach(() => {
  delete process.env.AGENTS_JSON;
  delete process.env.HEARTBEAT_AGENTS_JSON;
  delete process.env.DEFAULT_AGENT;
  delete process.env.DISCORD_TEST_MODE;
  delete process.env.GATEWAY_TEST_MODE;
});

function makeConfig(agentOverrides = {}) {
  return {
    agents: [
      { name: 'peggy', host: 'localhost', port: 8080 },
      { name: 'lucy', host: 'localhost', port: 8081 },
    ],
    routing: { defaultAgent: '', mentionPrefix: '@' },
    ...agentOverrides,
  };
}

test('loadAgentList: env JSON wins', () => {
  process.env.AGENTS_JSON = '[{"name":"envagent","host":"localhost","port":9000}]';
  fs.writeFileSync('agents.json', '[{"name":"fileagent","host":"localhost","port":9001}]');
  const agents = loadAgentList('AGENTS_JSON', 'agents.json');
  assert.deepEqual(agents, [{ name: 'envagent', host: 'localhost', port: 9000 }]);
});

test('loadAgentList: falls back to file when env unset', () => {
  fs.writeFileSync('agents.json', '[{"name":"fileagent","host":"localhost","port":9001}]');
  const agents = loadAgentList('AGENTS_JSON', 'agents.json');
  assert.equal(agents[0].name, 'fileagent');
});

test('loadAgentList: empty array when neither env nor file present', () => {
  assert.deepEqual(loadAgentList('AGENTS_JSON', 'agents.json'), []);
});

test('loadAgentList: invalid env JSON falls back to file', () => {
  process.env.AGENTS_JSON = 'not json';
  fs.writeFileSync('agents.json', '[{"name":"fileagent","host":"localhost","port":9001}]');
  const agents = loadAgentList('AGENTS_JSON', 'agents.json');
  assert.equal(agents[0].name, 'fileagent');
});

test('Router: configured defaultAgent wins when registered', () => {
  const config = makeConfig({ routing: { defaultAgent: 'lucy', mentionPrefix: '@' } });
  const router = new Router(config);
  assert.equal(router.defaultAgent, 'lucy');
});

test('Router: unregistered defaultAgent falls back to first agent', () => {
  const config = makeConfig({ routing: { defaultAgent: 'ghost', mentionPrefix: '@' } });
  const router = new Router(config);
  assert.equal(router.defaultAgent, 'peggy');
});

test('Router: empty DEFAULT_AGENT defaults to first agent', () => {
  const router = new Router(makeConfig());
  assert.equal(router.defaultAgent, 'peggy');
});

test('Router: empty fleet yields null defaultAgent', () => {
  const router = new Router({ agents: [], routing: { defaultAgent: '', mentionPrefix: '@' } });
  assert.equal(router.defaultAgent, null);
});

// query suffix must be unique per env state — it cache-keys the module
test('config: DISCORD_TEST_MODE=0 disables gateway.testMode when no GATEWAY_TEST_MODE', async () => {
  process.env.DISCORD_TEST_MODE = '0';
  const config = (await import('../src/config.js?test-mode-off')).default;
  assert.equal(config.gateway.testMode, false);
});

test('config: GATEWAY_TEST_MODE=1 supersedes legacy DISCORD_TEST_MODE', async () => {
  process.env.DISCORD_TEST_MODE = '0';
  process.env.GATEWAY_TEST_MODE = '1';
  const config = (await import('../src/config.js?test-mode-shared')).default;
  assert.equal(config.gateway.testMode, true);
});
