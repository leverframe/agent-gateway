/**
 * DotStore — persistent state for managed dots (data/dots.json).
 * Pure state: ids, names, ports-on-file. No process knowledge.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';

import { NameConflictError, PortCollisionError, StateCorruptError } from './errors.js';

const NAME_RE = /^[a-z][a-z0-9-]{1,31}$/;

export default class DotStore {
  constructor(filePath) {
    this.path = filePath;
    this.data = { version: 1, dots: [] };
  }

  load() {
    let raw;
    try {
      raw = fs.readFileSync(this.path, 'utf8');
    } catch {
      return this; // missing file = empty store
    }
    try {
      this.data = JSON.parse(raw);
    } catch (err) {
      throw new StateCorruptError(
        `${this.path} is not valid JSON (${err.message}). Fix or remove the file, then restart.`
      );
    }
    return this;
  }

  /** Atomic write: tmp file + rename, same durability posture as the journal.
   *  `_`-prefixed keys are runtime-only (e.g. _killing, _logBytes) — never persisted. */
  save() {
    fs.mkdirSync(path.dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(
      this.data,
      (key, value) => (key.startsWith('_') ? undefined : value),
      2
    ));
    fs.renameSync(tmp, this.path);
  }

  list() {
    return this.data.dots;
  }

  get(name) {
    return this.data.dots.find((d) => d.name === name) ?? null;
  }

  byId(id) {
    return this.data.dots.find((d) => d.id === id) ?? null;
  }

  /**
   * Slug-validate + uniqueness-check. Default: any present entry blocks reuse.
   * allowReclaim: crashed/stopped entries may be reclaimed (spec §6 crash-loop
   * recovery respawns under the same name); live states still hard-conflict.
   */
  validateName(name, { allowReclaim = false } = {}) {
    if (!NAME_RE.test(name)) {
      throw new NameConflictError(
        `invalid name "${name}": must match /^[a-z][a-z0-9-]{1,31}$/ (lowercase, starts with a letter)`
      );
    }
    const existing = this.get(name);
    if (existing) {
      if (allowReclaim && ['crashed', 'stopped'].includes(existing.state)) return name;
      throw new NameConflictError(`name "${name}" already in use (state: ${existing.state})`);
    }
    return name;
  }

  /** d + 5 hex chars, collision-checked against live set. */
  allocateId() {
    let id;
    do {
      id = 'd' + crypto.randomBytes(3).toString('hex').slice(0, 5);
    } while (this.byId(id));
    return id;
  }

  add(dot) {
    this.validateName(dot.name);
    this.data.dots.push(dot);
    this.save();
    return dot;
  }

  update(name, patch) {
    if ('name' in patch || 'id' in patch) {
      throw new Error('cannot patch identity fields');
    }
    const dot = this.get(name);
    if (!dot) return null;
    Object.assign(dot, patch);
    this.save();
    return dot;
  }

  remove(name) {
    const i = this.data.dots.findIndex((d) => d.name === name);
    if (i === -1) return false;
    this.data.dots.splice(i, 1);
    this.save();
    return true;
  }
}

/** True if we can bind the port right now — the only reliable collision check. */
export function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}

/** Lowest free port in [min,max] not in `taken`; throws when exhausted. */
export async function findFreePort(min, max, taken = new Set()) {
  for (let p = min; p <= max; p++) {
    if (!taken.has(p) && (await isPortFree(p))) return p;
  }
  throw new PortCollisionError(`no free port in range ${min}-${max}`);
}
