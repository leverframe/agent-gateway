import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cli = path.join(rootDir, 'mcp-bridge', 'bin', 'cli.mjs');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'mcp-bridge', 'package.json'), 'utf8'));

// Boot tests spawn a server process; skipped on Windows where process-tree
// teardown from node --test is unreliable. The help/version path is pure
// print-and-exit and runs everywhere.
const spawnsServer = process.platform === 'win32' ? 'spawns a server process' : false;

function runCli(args, { cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: cwd || rootDir,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

test('--help exits 0 and lists flags without binding', async () => {
  const { code, stdout } = await runCli(['--help']);
  assert.equal(code, 0);
  assert.match(stdout, /--port/);
  assert.match(stdout, /--host/);
  assert.match(stdout, /--config/);
  assert.match(stdout, /servers\.json/);
  assert.match(stdout, /npx @leverframe\/mcp-bridge/);
});

test('-h behaves like --help', async () => {
  const { code, stdout } = await runCli(['-h']);
  assert.equal(code, 0);
  assert.match(stdout, /--port/);
});

test('--version exits 0 and matches package.json', async () => {
  const { code, stdout } = await runCli(['--version']);
  assert.equal(code, 0);
  assert.match(stdout.trim(), /^@leverframe\/mcp-bridge \d+\.\d+\.\d+$/);
  assert.equal(stdout.trim(), `@leverframe/mcp-bridge ${pkg.version}`);
});

test('-v behaves like --version', async () => {
  const { code, stdout } = await runCli(['-v']);
  assert.equal(code, 0);
  assert.equal(stdout.trim(), `@leverframe/mcp-bridge ${pkg.version}`);
});

test('unknown flag exits non-zero with a hint', async () => {
  const { code, stderr } = await runCli(['--nope']);
  assert.notEqual(code, 0);
  assert.match(stderr, /--help/);
});

test('--port overrides the default bind', { skip: spawnsServer }, async () => {
  const child = spawn(process.execPath, [cli, '--port', '5999'], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('shim did not bind within 5s')), 5000);
      child.stdout.on('data', () => {
        if (/running on port 5999/.test(stdout)) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('close', (c) => reject(new Error(`shim exited early (code ${c})`)));
    });
    const res = await fetch('http://127.0.0.1:5999/health');
    const body = await res.json();
    assert.deepEqual(body, { status: 'ok', servers: [] });
  } finally {
    child.kill();
    await new Promise((resolve) => child.on('close', resolve));
  }
});

test('bare run from empty cwd: health-only hint + /health works', { skip: spawnsServer }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-bridge-cli-'));
  const child = spawn(process.execPath, [cli], {
    cwd: tmp,
    env: { ...process.env, BRIDGE_PORT: '0', SERVERS_JSON: undefined },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  try {
    let boundPort;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`shim did not bind within 5s (stderr: ${stderr})`)), 5000);
      child.stdout.on('data', () => {
        const m = stdout.match(/running on port (\d+)/);
        if (m) {
          boundPort = Number(m[1]);
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('close', (c) => reject(new Error(`shim exited early (code ${c}, stderr: ${stderr})`)));
    });
    assert.ok(boundPort > 0, 'ephemeral port resolved');
    assert.match(stderr, /no servers\.json found/);
    assert.match(stderr, /health only/);
    const res = await fetch(`http://127.0.0.1:${boundPort}/health`);
    const body = await res.json();
    assert.deepEqual(body, { status: 'ok', servers: [] });
  } finally {
    child.kill();
    await new Promise((resolve) => child.on('close', resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('--config wins over ambient SERVERS_JSON (explicit flag beats env)', { skip: spawnsServer }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-bridge-cli-'));
  const configFile = path.join(tmp, 'my-servers.json');
  fs.writeFileSync(configFile, JSON.stringify({ flagServer: { command: 'echo' } }));
  const child = spawn(process.execPath, [cli, '--config', configFile], {
    cwd: tmp,
    env: { ...process.env, BRIDGE_PORT: '0', SERVERS_JSON: JSON.stringify({ envServer: { command: 'echo' } }) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.on('data', (d) => (stdout += d));
  try {
    let boundPort;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('shim did not bind within 5s')), 5000);
      child.stdout.on('data', () => {
        const m = stdout.match(/running on port (\d+)/);
        if (m) {
          boundPort = Number(m[1]);
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('close', (c) => reject(new Error(`shim exited early (code ${c})`)));
    });
    const res = await fetch(`http://127.0.0.1:${boundPort}/health`);
    const body = await res.json();
    assert.deepEqual(body, { status: 'ok', servers: ['flagServer'] });
  } finally {
    child.kill();
    await new Promise((resolve) => child.on('close', resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
