/**
 * Tests for the shared @agent target parser.
 * Run: node --test test/parse-target.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseAgentTarget } from '../src/plugins/parse-target.js';

function fakeRouter({ mentionPrefix = '@', defaultAgent = 'peggy', agents = ['peggy', 'fran'] } = {}) {
  return {
    config: { routing: { mentionPrefix, defaultAgent } },
    defaultAgent,
    agents: new Map(agents.map((a) => [a, {}])),
  };
}

test('plain @agent prefix wins', () => {
  assert.equal(parseAgentTarget('@fran hello', fakeRouter()), 'fran');
});

test('prefix match is case-insensitive and lowercased', () => {
  assert.equal(parseAgentTarget('@FRAN hello', fakeRouter()), 'fran');
});

test('no prefix falls back to default agent', () => {
  assert.equal(parseAgentTarget('just chatting', fakeRouter()), 'peggy');
});

test('no prefix and no default configured returns null', () => {
  assert.equal(parseAgentTarget('just chatting', fakeRouter({ defaultAgent: null })), null);
});

test('unknown agent after prefix is returned as-is (prefix wins)', () => {
  assert.equal(parseAgentTarget('@nobody hi', fakeRouter()), 'nobody');
});

test('no prefix match consults extraMentionResolver', () => {
  const router = fakeRouter();
  const resolved = parseAgentTarget('<@123456 hi', router, {
    extraMentionResolver: (content) => (content.startsWith('<@') ? 'fran' : null),
  });
  assert.equal(resolved, 'fran');
});

test('resolver miss falls back to default agent', () => {
  assert.equal(
    parseAgentTarget('hello there', fakeRouter(), { extraMentionResolver: () => null }),
    'peggy'
  );
});
