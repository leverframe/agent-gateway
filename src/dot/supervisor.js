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
    this.envs = new Map(); // name -> FULL spawn env (secrets included; never persisted)
    this.adoptedPids = new Map(); // name -> pid adopted at boot (kill handle for orphans)
    this.spawning = new Set(); // names with an in-flight spawn (concurrency guard)
  }

  async spawn({ name, cmd, port = null, cwd = null, env = {}, wait = true }) {
    this.store.validateName(name, { allowReclaim: true });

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

    // Spec §6: crash-loop recovery = another spawn with the same name — id and
    // log file are reused, runtime fields reset for a fresh lifecycle.
    const existing = this.store.get(name);
    const reclaiming = !!existing && ['crashed', 'stopped'].includes(existing.state);
    const id = reclaiming ? existing.id : this.store.allocateId();
    const dot = {
      id,
      name,
      state: 'starting',
      cmd,
      cwd: cwd ?? process.cwd(),
      port: chosen,
      host: '127.0.0.1',
      pid: null,
      createdAt: reclaiming ? existing.createdAt : new Date().toISOString(),
      startedAt: null,
      restarts: 0,
      lastExit: null,
      crashTimes: [],
      // Secrets never touch disk: the full env lives only in supervisor memory
      // (this.envs); dots.json gets the filtered copy. Post-gateway-restart
      // respawns therefore lose spawn-time secret env — inherent to
      // secrets-never-persisted.
      env: DotSupervisor._filterEnv(env),
      logFile: reclaiming ? existing.logFile : path.join(this.opts.logsDir, `${id}-${name}.log`),
    };
    this.envs.set(name, env);
    if (reclaiming) {
      Object.assign(existing, dot); // same record, same id/logFile; appends to the old log
      existing._killing = false; // stale flag must not swallow the new lifecycle's exits
      delete existing._logBytes; // _appendLog re-seeds from statSync (logFile reused)
      this.store.save();
      await this._startChild(existing, wait);
      return existing;
    }
    this.store.add(dot);
    await this._startChild(dot, wait);
    return dot;
  }

  // Deliberately narrow heuristic: token/key/secret substrings are scrubbed;
  // PASSWORD/PAT/AUTH-style names pass — documented trade-off, not an accident.
  static _filterEnv(env) {
    return Object.fromEntries(Object.entries(env).filter(([k]) =>
      !k.toLowerCase().includes('token') && !k.toLowerCase().includes('key') && !k.toLowerCase().includes('secret')));
  }

  async spawn({ name, cmd, port = null, cwd = null, env = {}, wait = true }) {
    if (this.spawning.has(name)) {
      throw new NameConflictError(`spawn in progress for "${name}"`);
    }
    this.spawning.add(name);
    try {
      return await this._spawn(name, cmd, { port, cwd, env, wait });
    } finally {
      this.spawning.delete(name);
    }
  }

  async _spawn(name, cmd, { port = null, cwd = null, env = {}, wait = true }) {
    this.store.validateName(name, { allowReclaim: true });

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

    // Spec §6: crash-loop recovery = another spawn with the same name — id and
    // log file are reused, runtime fields reset for a fresh lifecycle.
    const existing = this.store.get(name);
    const reclaiming = !!existing && ['crashed', 'stopped'].includes(existing.state);
    const id = reclaiming ? existing.id : this.store.allocateId();
    const dot = {
      id,
      name,
      state: 'starting',
      cmd,
      cwd: cwd ?? process.cwd(),
      port: chosen,
      host: '127.0.0.1',
      pid: null,
      createdAt: reclaiming ? existing.createdAt : new Date().toISOString(),
      startedAt: null,
      restarts: 0,
      lastExit: null,
      crashTimes: [],
      // Secrets never touch disk: the full env lives only in supervisor memory
      // (this.envs); dots.json gets the filtered copy. Post-gateway-restart
      // respawns therefore lose spawn-time secret env — inherent to
      // secrets-never-persisted.
      env: DotSupervisor._filterEnv(env),
      logFile: reclaiming ? existing.logFile : path.join(this.opts.logsDir, `${id}-${name}.log`),
    };
    this.envs.set(name, env);
    if (reclaiming) {
      Object.assign(existing, dot); // same record, same id/logFile; appends to the old log
      existing._killing = false; // stale flag must not swallow the new lifecycle's exits
      delete existing._logBytes; // _appendLog re-seeds from statSync (logFile reused)
      this.store.save();
      await this._startChild(existing, wait);
      return existing;
    }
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
      env: { ...process.env, ...(this.envs.get(dot.name) ?? dot.env) },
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
      const pending = this.restartTimers.get(dot.name);
      if (pending) { clearTimeout(pending); this.restartTimers.delete(dot.name); }
      dot._killing = true; // this exit is ours; never route it through restart logic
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
      if (dot._killing) return false; // kill() during in-flight spawn: stop polling now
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
    this._appendLog(dot, `\n===== exit ${new Date().toISOString()} (code: ${code}, signal: ${signal}) =====\n`);
    this.children.delete(dot.name);
    dot.lastExit = { code, signal, at: new Date().toISOString() };

    // Ignore exits we caused ourselves (kill paths manage their own state).
    if (dot._killing) {
      dot._killing = false;
      return;
    }

    dot.crashTimes.push(Date.now());
    dot.crashTimes = dot.crashTimes.filter(
      (t) => Date.now() - t < this.opts.crashLoopWindowMs
    );

    if (dot.crashTimes.length > this.opts.crashLoopMax) {
      dot.state = 'crashed'; // breaker tripped: no auto-restart, explicit respawn
      this.store.update(dot.name, { state: dot.state, lastExit: dot.lastExit, crashTimes: dot.crashTimes });
      this._sendAlert(`🔴 dot "${dot.name}" crash-looped (${dot.crashTimes.length} exits in ${Math.round(this.opts.crashLoopWindowMs / 1000)}s) — breaker tripped, respawn with: dot spawn --name ${dot.name}`);
      return;
    }

    // Exponential backoff: 1s, 2s, 4s … cap; reset after stable running.
    const stableMs = dot.startedAt ? Date.now() - Date.parse(dot.startedAt) : 0;
    const reset = stableMs > this.opts.stableResetMs;
    dot.restarts = reset ? 1 : dot.restarts + 1;
    const delay = Math.min(
      this.opts.backoffBaseMs * 2 ** (dot.restarts - 1),
      this.opts.backoffCapMs
    );
    dot.state = 'restarting';
    this.store.update(dot.name, {
      state: dot.state, restarts: dot.restarts, lastExit: dot.lastExit, crashTimes: dot.crashTimes,
    });

    const timer = setTimeout(() => {
      this.restartTimers.delete(dot.name);
      const fresh = this.store.get(dot.name);
      if (!fresh || fresh.state !== 'restarting') return; // killed while waiting
      this._startChild(fresh).catch((err) => console.error(`[dots] restart of "${dot.name}" failed: ${err.message}`)); // failure already persisted
    }, delay);
    this.restartTimers.set(dot.name, timer);
  }

  _sendAlert(msg) {
    const url = this.opts.webhookUrl;
    if (!url) { console.warn('[dots]', msg); return; }
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: msg }),
      signal: AbortSignal.timeout(5000),
    }).catch((err) => console.warn('[dots] alert webhook failed:', err.message));
  }

  async _killChild(dot, { force = false } = {}) {
    const child = this.children.get(dot.name);
    if (!child || child.exitCode !== null) {
      // No live child handle — but a boot-adopted dot still needs its kill path.
      if (this.adoptedPids.has(dot.name)) await this._killAdopted(dot, { force });
      return;
    }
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
      await this._awaitGroupGone(groupAlive, 2000);
      return;
    }
    signalGroup('SIGTERM');
    // Wait out the whole group: the shell may not exec its command, so only a
    // group-liveness check proves the real server died too.
    const deadline = Date.now() + TERM_GRACE_MS;
    while (groupAlive() && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (groupAlive()) {
      signalGroup('SIGKILL');
      await this._awaitGroupGone(groupAlive, 2000);
    }
  }

  /**
   * Kill a dot we only know by pid (boot-adopted orphans). Adopted pids are
   * not guaranteed process-group leaders (we didn't spawn them), so probe and
   * signal BOTH the group and the bare pid, and require both to be gone.
   */
  async _killAdopted(dot, { force = false } = {}) {
    const pid = this.adoptedPids.get(dot.name) ?? dot.pid;
    if (!pid) return;
    const pgid = process.platform === 'win32' ? null : -pid;
    const alive = async () => {
      if (pgid !== null) { try { process.kill(pgid, 0); return true; } catch { /* not a leader; fall through */ } }
      try { process.kill(pid, 0); return true; } catch { return false; }
    };
    const signal = (sig) => {
      if (pgid !== null) { try { process.kill(pgid, sig); } catch { /* not a leader */ } }
      try { process.kill(pid, sig); } catch { /* gone */ }
    };
    if (!(await alive())) return;
    signal(force ? 'SIGKILL' : 'SIGTERM');
    const deadline = Date.now() + (force ? 2000 : TERM_GRACE_MS);
    while ((await alive()) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (await alive()) signal('SIGKILL');
    await this._awaitGroupGone(alive, 2000);
  }

  /** Poll until the kill target is reaped (SIGKILL takes effect asynchronously). */
  async _awaitGroupGone(alive, capMs) {
    const deadline = Date.now() + capMs;
    while ((await alive()) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async kill(name, { force = false } = {}) {
    const dot = this.store.get(name);
    if (!dot) throw new UnknownDotError(`unknown dot "${name}" (known: ${this.store.list().map((d) => d.name).join(', ') || 'none'})`);

    const timer = this.restartTimers.get(name);
    if (timer) { clearTimeout(timer); this.restartTimers.delete(name); }
    dot._killing = true;

    await this._killChild(dot, { force });

    this.children.delete(name);
    this.envs.delete(name);
    this.adoptedPids.delete(name);
    this.store.remove(name);
    return { name, id: dot.id, logFile: dot.logFile }; // log kept per spec §6
  }

  summary() {
    return this.store.list().map((d) => ({
      name: d.name, id: d.id, state: d.state, port: d.port, restarts: d.restarts, pid: d.pid,
    }));
  }

  /**
   * Boot sweep for orphaned dots (gateway died hard; children reparented to init).
   * Adopt = pid alive AND /health answers on the recorded port (shape-checked).
   * Never kill an unverified pid (fleet hostname-check discipline, applied to pids).
   */
  async boot() {
    for (const dot of this.store.list()) {
      if (!['running', 'restarting', 'starting'].includes(dot.state)) continue;
      if (this.restartTimers.has(dot.name)) continue;

      const pidAlive = await this._pidAlive(dot.pid);
      const portHealthy = await this._portHealthy(dot);

      if (pidAlive && portHealthy) {
        console.log(`[dots] adopted orphan "${dot.name}" (pid ${dot.pid}, port ${dot.port})`);
        this.adoptedPids.set(dot.name, dot.pid); // kill handle: this.children stays empty for adopted dots
        continue;
      }

      if (pidAlive && !portHealthy) {
        console.warn(`[dots] "${dot.name}" pid ${dot.pid} alive but port ${dot.port} dead — respawning`);
        await this._killAdopted(dot, {}); // group+pid probe: shells may not exec; bare-kill leaks the grandchild
        await this._respawn(dot);
        continue;
      }

      // pid dead
      if (await isPortFree(dot.port)) {
        await this._respawn(dot);
      } else {
        // Foreign squatter on our port: hard-stop this dot, never kill blindly.
        this.store.update(dot.name, { state: 'crashed', lastExit: { code: null, signal: null, at: new Date().toISOString(), reason: 'foreign port squatter' } });
        this._sendAlert(`🔴 dot "${dot.name}" port ${dot.port} is held by an unknown process (pid ${dot.pid} dead) — parked as crashed, manual resolution needed`);
      }
    }
  }

  async _pidAlive(pid) {
    if (!pid) return false;
    return new Promise((resolve) => {
      try {
        process.kill(pid, 0);
        resolve(true);
      } catch {
        resolve(false);
      }
    });
  }

  /** Health probe + shape check: JSON with a `status` field (spec risk-1 mitigation). */
  async _portHealthy(dot) {
    try {
      const res = await fetch(`http://127.0.0.1:${dot.port}/health`, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) return false;
      const body = await res.json();
      return body && typeof body === 'object' && 'status' in body;
    } catch {
      return false;
    }
  }

  async _respawn(dot) {
    dot.restarts += 1;
    this.store.update(dot.name, { state: 'starting', restarts: dot.restarts });
    try {
      await this._startChild(dot, true);
    } catch (err) {
      console.error(`[dots] respawn of "${dot.name}" failed: ${err.message}`);
      this.store.update(dot.name, { state: 'crashed' });
    }
  }

  /** Gateway shutdown: TERM tree, grace, KILL stragglers. State stays 'running'
   *  in dots.json so boot() revives — composition of the journal/drain story. */
  async stopAll() {
    const names = new Set([...this.children.keys(), ...this.adoptedPids.keys()]);
    for (const name of names) {
      const dot = this.store.get(name);
      if (dot) dot._killing = true;
    }
    await Promise.allSettled([...names].map((name) => this._killChild(this.store.get(name) ?? { name, pid: null }, {})));
    for (const child of this.children.values()) {
      try { if (child.exitCode === null) child.kill('SIGKILL'); } catch { /* gone */ }
    }
    this.children.clear();
    this.adoptedPids.clear();
    // Dots whose cleared timer never fired persist 'restarting' in dots.json — boot() revives them.
    for (const timer of this.restartTimers.values()) clearTimeout(timer);
    this.restartTimers.clear();
  }
}
