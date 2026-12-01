# Restart Safeguards — What Happens When the Gateway Restarts

Failure modes per layer, what is protected, and what still isn't.
Written after a gateway restart ate an in-flight agent turn ("I was
interrupted by a gateway restart and couldn't safely resume the previous
turn. Please send that last request again.").

## Failure-mode matrix

| Layer                                                                      | On restart                                                                                                                                      | Recovery                                                                                                                                                             |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **This gateway** (node process / container)                                | In-flight turn killed; message used to be **silently lost** (Discord does not redeliver MESSAGE_CREATE for the offline window)                  | ✅ Now: journal + drain + dedup (below)                                                                                                                              |
| **MCP Bridge** (:5555)                                                     | In-flight `tools/call` gets connection reset; bridge is per-request stateless (fresh npx child each call) so nothing else to lose               | ⚠️ Caller must retry manually; retried creates (`create_issue`, `create_comment`, `github add`) can **duplicate side effects** — no idempotency keys                 |
| **OpenClaw agent gateway** (`hermes gateway restart` / `killall openclaw`) | In-flight LLM turn killed mid-stream; session transcript persists, but there is **no mid-turn resume** — partial tool calls are not compensated | ⚠️ By design: the agent's "please resend" message is the correct pattern. Before resending a request that had tool side effects, check whether they already happened |
| **Task orchestrator backend** (the fleet's task queue service)             | Stateless MCP server; `in_progress` tasks keep their stored lease                                                                               | ✅ Lease + Sweeper return them to `active` within ≤ lease (900s) + sweep tick (60s); reaping is free (no fail-budget burn)                                           |

## Safeguards implemented here

1. **Message journal** (`src/gateway/journal.js`) — every accepted
   platform message is appended to `JOURNAL_PATH`
   (`data/message-journal.jsonl`, persisted via the `gateway-data`
   volume) before processing, and marked `done`/`error` when finished.
   - **Nothing is silently lost**: on boot, messages still `pending`
     from the previous run are reported in a prominent log block,
     exposed on `/debug`, and POSTed to `ALERT_WEBHOOK_URL` if set
     (Discord webhook JSON or ntfy plain-text, auto-detected).
   - **No double-processing**: a redelivered event (discord.js RESUME
     replays buffered events after a reconnect) is recognized as a
     duplicate and skipped. A replayed message that was still `pending`
     is _re-processed_ rather than dropped — it never completed, so
     losing it would be worse.
   - Journal is compacted at boot: terminal entries older than 7 days
     are dropped, pending entries always kept.

2. **Drain on shutdown** (`Router.drain` + `Gateway.shutdown`) —
   SIGTERM/SIGINT waits up to `DRAIN_TIMEOUT_MS` (default 10s) for
   in-flight messages to finish before destroying the Discord client.
   Compose `stop_grace_period: 15s` gives the drain room before SIGKILL.
   A second signal force-exits, so a stuck drain can never wedge a restart.

3. **Compose hardening** — `stop_grace_period`, a `/health` healthcheck
   (a hung gateway now gets restarted, not just a dead one), and the
   `gateway-data` volume so the journal survives container recreation.

4. **Non-fatal plugin failure** — a bad Discord token or a Discord
   outage at boot logs an error and continues headless instead of
   crash-looping the whole gateway (which would also kill /health and
   the journal reporting).

5. **User-visible errors** — if message handling throws, the user now
   gets a "not delivered, please resend" reply instead of silence;
   silence is what made restarts look like lost messages.

6. **Test mode is now env-controlled** — `DISCORD_TEST_MODE=0` enables
   real routing (the hardcoded test short-circuit is preserved as the
   default so deployed behavior is unchanged until you opt in).

Run tests: `node --test test/`

## Known remaining gaps (not implemented here)

- **MCP bridge idempotency** — the bridge (canonical source: the
  [`mcp-bridge/`](./mcp-bridge/) package in this repo) has no `Idempotency-Key`
  support or request journal. A
  gateway-restart retry of `create_issue` / `create_comment` / `add`
  can create duplicates. Recommended: accept an `Idempotency-Key`
  header and cache the last response per key.
- **MCP-BRIDGE-TROUBLESHOOTING.md recommends blind restarts** (nightly
  cron restart as a memory fix). Those kill in-flight calls; replace
  with drain-then-restart or at least warn.
- **AgentAdapter Discord fallback** (`src/agent/AgentAdapter.js:96-115`)
  can double-deliver a message to the agent channel if the caller
  retries after a timeout (it sends, then returns a placeholder with no
  response polling). Make it idempotent or disable it.
- **Heartbeat collector** — flap counters (`consecutiveFails`) and
  history reset on restart, and the startup `checkAll()` can race the
  first cron tick (double webhook sends). Persist counters, serialize checks.
- **Agent-side resume** — OpenClaw agents have no "turn was interrupted,
  check for partial side effects before re-running" instruction. Worth
  adding to agent prompts: when resuming after a restart, first check
  whether tool side effects already landed instead of blindly re-running.

## Agent processes (dots)

The journal protects messages and drain protects turns; dots extend the same story to
processes: `data/dots.json` records each managed agent, boot adopts survivors after a
hard kill, and the crash-loop breaker stops poison commands from burning CPU. Kill is
the only removal verb — nothing disappears silently.
