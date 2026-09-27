/**
 * Message Journal
 *
 * Restart-safety for the gateway. Every accepted platform message is
 * recorded to an append-only JSONL file before processing starts, and
 * marked done/error when the gateway has finished with it (reply sent,
 * or the user was notified of a failure).
 *
 * On boot, entries still marked "pending" are messages a previous
 * gateway run accepted but never finished — the exact turns that a
 * restart used to swallow silently. They are reported at startup
 * (log + optional webhook) and exposed on /health.
 *
 * Redelivery protection: if a platform replays an event after a
 * restart (e.g. discord.js RESUME replays buffered events), a message
 * already marked done/error is recognized as a duplicate and skipped,
 * so restarts cannot double-process a completed message. A replayed
 * message whose entry is still pending is re-processed instead of
 * dropped — it never completed, so losing it would be worse.
 */

import fs from 'node:fs';
import path from 'node:path';

const RETENTION_MS_DEFAULT = 7 * 24 * 60 * 60 * 1000; // 7 days

export default class MessageJournal {
  /**
   * @param {string} journalPath path to the JSONL journal file
   * @param {object} [options]
   * @param {number} [options.retentionMs] how long terminal entries are kept
   */
  constructor(journalPath, { retentionMs = RETENTION_MS_DEFAULT } = {}) {
    this.journalPath = journalPath;
    this.retentionMs = retentionMs;
    /** @type {Map<string, {status: string, ts: number, meta: object}>} insertion-ordered, last write wins */
    this.entries = new Map();
    /** Pending entries found at load() time — messages lost to a previous run. */
    this.interrupted = [];
    this.bootTime = Date.now();
  }

  /**
   * Load (and compact) the journal. Must be called once at boot, before
   * any begin()/finish() in this process, so `interrupted` only reflects
   * the previous run. Tolerates missing and corrupt files.
   */
  load(now = Date.now()) {
    this.entries.clear();
    this.interrupted = [];

    let raw;
    try {
      raw = fs.readFileSync(this.journalPath, 'utf8');
    } catch {
      return this; // no journal yet — first run
    }

    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed);
        if (!entry.id || !entry.status) continue;
        this.entries.set(entry.id, entry); // later lines win
      } catch {
        console.warn('[Journal] Skipping corrupt journal line');
      }
    }

    this.interrupted = [...this.entries.values()].filter((e) => e.status === 'pending');
    this._compact(now);
    return this;
  }

  /**
   * Record the start of processing for a message.
   * @returns {{duplicate: boolean, resumed: boolean}} duplicate = already
   *   finished in a previous or current run (skip it); resumed = was
   *   interrupted by a restart and may be re-processed.
   */
  begin(id, meta = {}) {
    const existing = this.entries.get(id);
    if (existing) {
      if (existing.status === 'pending') {
        return { duplicate: false, resumed: true };
      }
      return { duplicate: true, resumed: false };
    }

    const entry = { id, status: 'pending', ts: Date.now(), meta };
    this.entries.set(id, entry);
    this._append(entry);
    return { duplicate: false, resumed: false };
  }

  /**
   * Mark a message finished. status 'done' = user got a reply;
   * 'error' = user was told it failed. Either way a redelivery is a
   * duplicate, not something to re-run.
   */
  finish(id, status = 'done', meta = {}) {
    const existing = this.entries.get(id);
    if (!existing) return;
    const entry = {
      id,
      status,
      ts: Date.now(),
      meta: { ...existing.meta, ...meta },
    };
    this.entries.set(id, entry);
    this._append(entry);
  }

  /** Messages accepted by THIS run and not yet finished. */
  pendingCount() {
    let n = 0;
    for (const e of this.entries.values()) {
      if (e.status === 'pending' && e.ts >= this.bootTime) n++;
    }
    return n;
  }

  stats() {
    return {
      tracked: this.entries.size,
      interrupted: this.interrupted.length,
      pending: this.pendingCount(),
      path: this.journalPath,
    };
  }

  _append(entry) {
    try {
      fs.mkdirSync(path.dirname(this.journalPath), { recursive: true });
      fs.appendFileSync(this.journalPath, JSON.stringify(entry) + '\n');
    } catch (err) {
      // Journal failure must never take down message handling; worst case
      // we lose dedup/interruption reporting, not the message itself.
      console.error('[Journal] Write failed:', err.message);
    }
  }

  /** Rewrite the journal without terminal entries older than retention. */
  _compact(now = Date.now()) {
    const cutoff = now - this.retentionMs;
    const kept = [...this.entries.values()].filter(
      (e) => e.status === 'pending' || e.ts >= cutoff
    );
    if (kept.length === this.entries.size) return;

    const tmp = this.journalPath + '.tmp';
    try {
      fs.mkdirSync(path.dirname(this.journalPath), { recursive: true });
      fs.writeFileSync(tmp, kept.map((e) => JSON.stringify(e)).join('\n') + (kept.length ? '\n' : ''));
      fs.renameSync(tmp, this.journalPath);
      this.entries = new Map(kept.map((e) => [e.id, e]));
    } catch (err) {
      console.warn('[Journal] Compaction failed, continuing with in-memory state:', err.message);
    }
  }
}
