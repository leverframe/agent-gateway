/** Run: node --test test/dot/cli.test.js */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs, main } from '../../src/dot/cli.js';

test('parseArgs: spawn requires --name and --cmd', () => {
  assert.deepEqual(
    parseArgs(['spawn', '--name', 'fran', '--cmd', 'node x.js']),
    { verb: 'spawn', name: 'fran', cmd: 'node x.js', opts: {} }
  );
  assert.throws(() => parseArgs(['spawn', '--name', 'fran']), /--cmd/);
});

test('parseArgs: ls/kill/logs shapes', () => {
  assert.deepEqual(parseArgs(['ls', '--json']), { verb: 'ls', opts: { json: true } });
  assert.deepEqual(parseArgs(['kill', 'fran', '--force']), { verb: 'kill', name: 'fran', opts: { force: true } });
  assert.deepEqual(parseArgs(['logs', 'fran', '-n', '5', '--follow']), { verb: 'logs', name: 'fran', opts: { n: 5, follow: true } });
  assert.throws(() => parseArgs(['kill']), /usage/i);
});

test('main: gateway unreachable → exit code 2, not a stack trace', async () => {
  const code = await main(['ls'], { gatewayUrl: 'http://127.0.0.1:1', fetchImpl: globalThis.fetch });
  assert.equal(code, 2);
});

test('parseArgs: --help/-h anywhere wins over the verb switch and spawn requirements', () => {
  assert.deepEqual(parseArgs(['--help']), { verb: 'help', opts: { help: true } });
  assert.deepEqual(parseArgs(['spawn', '--help']), { verb: 'help', opts: { help: true } });
  // flags parsed before -h ride along; help still wins
  const mid = parseArgs(['spawn', '--name', 'fran', '-h']);
  assert.equal(mid.verb, 'help');
  assert.equal(mid.opts.help, true);
});

test('main: --help prints help and exits 0 without contacting the gateway', async () => {
  const code = await main(['--help'], { gatewayUrl: 'http://127.0.0.1:1' });
  assert.equal(code, 0);
});

test('main: unknown verb → usage + exit 1', async () => {
  const code = await main(['frobnicate'], { gatewayUrl: 'http://127.0.0.1:1', fetchImpl: globalThis.fetch });
  assert.equal(code, 1);
});
