/**
 * DotSupervisor — child-process lifecycle for managed dots.
 * The only module that touches child_process. In-process by design:
 * compose restart policy guards the gateway; boot() revives dots.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { findFreePort, isPortFree } from './store.js';
import { NameConflictError, PortCollisionError, SpawnTimeoutError, UnknownDotError } from './errors.js';

const TERM_GRACE_MS = 5000;

export default class DotSupervisor {
  constructor(store, opts = {}) {
    this.store = store;
    this.opts = {
      portMin: parseInt(process.env.DOT_PORT_MIN || '3100', 10),
      portMax: parseInt(process.env.DOT_PORT_MAX || '3199', 10),
      spawnTimeoutMs: parseInt(process.env.DOT_SPAWN_TIMEOUT_MS || '15000', 10),
      backoffBaseMs: 1000,
      backoffCapMs: 60000,
      stableResetMs: 5 * 60 * 1000,
      crashLoopWindowMs: 60 * 1000,
      crashLoopMax: 5,
      logMaxBytes: parseInt(process.env.DOT_LOG_MAX_BYTES || String(10 * 1024 * 1024), 10),
      webhookUrl: process.env.HEARTBEAT_WEBHOOK_URL || process.env.WEBHOOK_URL || '',
      logsDir: process.env.DOT_LOGS_DIR || 'data/logs',
      ...opts,
    };
    this.children = new Map(); // name -> ChildProcess
    this.restartTimers = new Map(); // name -> pending restart timer
  }

  async spawn({ name, cmd, port = null, cwd = null, env = {}, wait = true }) {
    this.store.validateName(name);

    const taken = new Set(
      this.store.list()
        .filter((d) => !['stopped', 'crashed'].includes(d.state))
        .map((d) => d.port)
    );
    let chosen;
    if (port != null) {
      if (!(await isPortFree(port))) {
        throw new PortCollisionError(`pinned port ${port} is in use — pick another or omit --port`);
      }
      chosen = port;
    } else {
      chosen = await findFreePort(this.opts.portMin, this.opts.portMax, taken);
    }

    const id = this.store.allocateId();
    const dot = {
      id,
      name,
      state: 'starting',
      cmd,
      cwd: cwd ?? process.cwd(),
      port: chosen,
      host: '127.0.0.1',
      pid: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      restarts: 0,
      lastExit: null,
      crashTimes: [],
      env: Object.fromEntries(Object.entries(env).filter(([k]) =>
        !k.toLowerCase().includes('token') && !k.toLowerCase().includes('key') && !k.toLowerCase().includes('secret'))),
      logFile: path.join(this.opts.logsDir, `${id}-${name}.log`),
    };
    this.store.add(dot);
    await this._startChild(dot, wait);
    return dot;
  }

  async _startChild(dot, wait = true) {
    fs.mkdirSync(this.opts.logsDir, { recursive: true });
    this._appendLog(dot, `\n===== spawn ${new Date().toISOString()} (restarts: ${dot.restarts}) =====\n`);

    const child = nodeSpawn(dot.cmd, {
      shell: true,
      cwd: dot.cwd,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...dot.env },
      // Detached = own process group: shells don't reliably exec their command,
      // so TERM/KILL must hit the whole group (shell + real server) or the port
      // stays held. Orphan path handled in boot().
    });
    dot.pid = child.pid;
    dot.state = 'starting';
    dot.startedAt = new Date().toISOString();
    this.store.update(dot.name, { pid: dot.pid, state: dot.state, startedAt: dot.startedAt });

    child.stdout.on('data', (b) => this._appendLog(dot, b));
    child.stderr.on('data', (b) => this._appendLog(dot, b));
    child.on('exit', (code, signal) => this._onExit(dot, code, signal));
    this.children.set(dot.name, child);

    if (!wait) return dot;

    const ready = await this._waitHealthy(dot);
    if (!ready) {
      await this._killChild(dot, { force: true });
      this.children.delete(dot.name);
      dot.state = 'crashed';
      dot.lastExit = { code: null, signal: null, at: new Date().toISOString(), reason: 'readiness timeout' };
      this.store.update(dot.name, { state: dot.state, lastExit: dot.lastExit });
      const tail = this.tail(dot.name, 20);
      throw new SpawnTimeoutError(
        `dot "${dot.name}" never answered /health within ${this.opts.spawnTimeoutMs}ms.\n` +
        `Last log lines:\n${tail}`
      );
    }
    dot.state = 'running';
    this.store.update(dot.name, { state: 'running' });
    return dot;
  }

  async _waitHealthy(dot) {
    const deadline = Date.now() + this.opts.spawnTimeoutMs;
    while (Date.now() < deadline) {
      const child = this.children.get(dot.name);
      if (child && child.exitCode !== null) return false; // already dead
      try {
        const res = await fetch(`http://127.0.0.1:${dot.port}/health`, { signal: AbortSignal.timeout(1000) });
        if (res.ok) {
          await res.json(); // shape check: must be JSON per AgentAdapter contract
          return true;
        }
      } catch {
        // not up yet; keep polling
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }

  _appendLog(dot, buf) {
    try {
      let chunk = buf.toString();
      if (dot._logBytes == null) {
        try { dot._logBytes = fs.statSync(dot.logFile).size; } catch { dot._logBytes = 0; }
      }
      dot._logBytes += Buffer.byteLength(chunk);
      if (dot._logBytes > this.opts.logMaxBytes) {
        // Size-cap truncate: keep the tail, no rotation machinery.
        const lines = chunk.split('\n');
        chunk = `[log truncated at ${this.opts.logMaxBytes} bytes]\n` + lines.slice(-Math.ceil(lines.length / 4)).join('\n');
        fs.writeFileSync(dot.logFile, chunk);
        dot._logBytes = Buffer.byteLength(chunk);
      } else {
        fs.appendFileSync(dot.logFile, chunk);
      }
    } catch {
      // log write must never crash the supervisor
    }
  }

  /** Last n lines of a dot's log (also used by API + spawn-timeout errors). */
  tail(name, n = 50) {
    const dot = this.store.get(name);
    if (!dot) throw new Error(`no dot "${name}"`);
    try {
      const raw = fs.readFileSync(dot.logFile, 'utf8');
      return raw.split('\n').slice(-n).join('\n');
    } catch {
      return '(no log yet)';
    }
  }

  _onExit(dot, code, signal) {
    // Implemented in Task 8
  }

  async _killChild(dot, { force = false } = {}) {
    const child = this.children.get(dot.name);
    if (!child || child.exitCode !== null) return;
    const pgid = process.platform === 'win32' ? null : -child.pid;
    const groupAlive = () => {
      if (pgid === null) return child.exitCode === null;
      try { process.kill(pgid, 0); return true; } catch { return false; }
    };
    const signalGroup = (sig) => {
      if (pgid !== null) { try { process.kill(pgid, sig); } catch { /* gone */ } }
      try { child.kill(sig); } catch { /* gone */ }
    };
    if (force) {
      signalGroup('SIGKILL');
      return;
    }
    signalGroup('SIGTERM');
    // Wait out the whole group: the shell may not exec its command, so only a
    // group-liveness check proves the real server died too.
    const deadline = Date.now() + TERM_GRACE_MS;
    while (groupAlive() && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (groupAlive()) signalGroup('SIGKILL');
  }

  async kill(name, { force = false } = {}) {
    // Minimal for Task 7 tests; completed in Task 9.
    const dot = this.store.get(name);
    if (!dot) throw new UnknownDotError(`unknown dot "${name}"`);
    await this._killChild(dot, { force });
    this.children.delete(name);
    this.store.remove(name);
    return dot;
  }

  summary() {
    return this.store.list().map((d) => ({
      name: d.name, id: d.id, state: d.state, port: d.port, restarts: d.restarts, pid: d.pid,
    }));
  }

  async boot() {}       // Task 10
  async stopAll() {}    // Task 12
}
