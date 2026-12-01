#!/usr/bin/env node
/**
 * dot CLI — thin HTTP client over the gateway /dots API.
 * Exit codes: 0 ok · 1 usage/conflict/missing · 2 gateway unreachable.
 * `--follow` tails via periodic re-fetch (2s interval) until Ctrl-C.
 */
import { pathToFileURL } from 'node:url';

import { GatewayUnreachableError } from './errors.js';

export function parseArgs(argv) {
  const [verb, ...rest] = argv;
  const usage = 'usage: dot spawn --name <slug> --cmd "<cmd>" [--port n] [--cwd dir] [--no-wait] | ' +
    'dot ls [--json] | dot kill <name> [--force] | dot logs <name> [-n lines] [--follow]';
  const opts = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--json') opts.json = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--follow') opts.follow = true;
    else if (a === '--no-wait') opts.wait = false;
    else if (a === '-n') opts.n = parseInt(rest[++i], 10);
    else if (a === '--name') opts.name = rest[++i];
    else if (a === '--cmd') opts.cmd = rest[++i];
    else if (a === '--port') opts.port = parseInt(rest[++i], 10);
    else if (a === '--cwd') opts.cwd = rest[++i];
    else if (a === '--env') (opts.env ??= []).push(rest[++i]);
    else if (a === '-h' || a === '--help') opts.help = true;
    else positional.push(a);
  }

  if (opts.help || verb === '-h' || verb === '--help') {
    // --help/-h anywhere wins over the verb switch + spawn requirements
    return { verb: 'help', opts: { ...opts, help: true } };
  }

  if (!verb) throw new Error(usage); // bare `dot` prints usage, not `unknown verb "undefined"`

  switch (verb) {
    case 'spawn': {
      const { name, cmd, ...rest } = opts; // --name/--cmd are positional fields, not output opts
      if (!name || !cmd) throw new Error(usage);
      return { verb, name, cmd, opts: rest };
    }
    case 'ls':
      return { verb, opts };
    case 'kill':
    case 'logs': {
      const name = positional[0];
      if (!name) throw new Error(usage);
      return { verb, name, opts };
    }
    default:
      throw new Error(`unknown verb "${verb}"\n${usage}`);
  }
}

async function api(gatewayUrl, path, init, fetchImpl = globalThis.fetch) {
  try {
    const res = await fetchImpl(`${gatewayUrl}${path}`, init);
    const isJson = res.headers.get('content-type')?.includes('json');
    return { res, body: isJson ? await res.json() : await res.text() };
  } catch (err) {
    throw new GatewayUnreachableError(`gateway unreachable at ${gatewayUrl} (${err.message})`);
  }
}

export async function main(argv, { gatewayUrl = process.env.DOT_GATEWAY_URL || 'http://127.0.0.1:3000', fetchImpl } = {}) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    console.error(err.message);
    return 1;
  }
  if (parsed.verb === 'help') {
    console.log(
      'dot — manage persistent agents on the gateway\n' +
      '\n' +
      '  dot spawn --name <slug> --cmd "<cmd>" [--port n] [--cwd dir] [--no-wait] [--env K=V]  register + supervise an agent\n' +
      '  dot ls [--json]                                list managed dots\n' +
      '  dot kill <name> [--force]                      stop and remove a dot (log kept)\n' +
      "  dot logs <name> [-n lines] [--follow]          tail a dot's log"
    );
    return 0;
  }

  try {
    switch (parsed.verb) {
      case 'spawn': {
        const env = {};
        for (const kv of parsed.opts.env ?? []) {
          const i = kv.indexOf('=');
          if (i > 0) env[kv.slice(0, i)] = kv.slice(i + 1);
        }
        const { res, body } = await api(gatewayUrl, '/dots/spawn', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: parsed.name, cmd: parsed.cmd, port: parsed.opts.port ?? null,
            cwd: parsed.opts.cwd ?? null, env, wait: parsed.opts.wait !== false }),
        }, fetchImpl);
        if (res.status === 201) {
          console.log(`${body.name}  id=${body.id}  port=${body.port}  state=${body.state}\nendpoint: ${body.endpoint}`);
          return 0;
        }
        console.error(`${res.status}: ${body.reason}`);
        if (res.status === 504 && typeof body.reason === 'string') console.error(body.reason.split('\n').slice(1).join('\n'));
        return 1;
      }
      case 'ls': {
        const { res, body } = await api(gatewayUrl, '/dots', undefined, fetchImpl);
        if (!res.ok) { console.error(body.reason ?? res.status); return 1; }
        if (parsed.opts.json) { console.log(JSON.stringify(body, null, 2)); return 0; }
        console.log('NAME  ID  PORT  STATE  RESTARTS  ENDPOINT');
        for (const d of body) console.log(`${d.name}  ${d.id}  ${d.port}  ${d.state}  ${d.restarts}  ${d.endpoint}`);
        return 0;
      }
      case 'kill': {
        const q = parsed.opts.force ? '?force=1' : '';
        const { res, body } = await api(gatewayUrl, `/dots/${parsed.name}${q}`, { method: 'DELETE' }, fetchImpl);
        if (res.ok) { console.log(`killed ${parsed.name} (log kept: ${body.logFile})`); return 0; }
        console.error(`${res.status}: ${body.reason}`);
        return 1;
      }
      case 'logs': {
        if (parsed.opts.follow) {
          // Client-side tail: re-fetch the tail every 2s until Ctrl-C or the dot is gone.
          const qs = new URLSearchParams();
          qs.set('lines', String(parsed.opts.n || 20));
          for (;;) {
            const { res, body } = await api(gatewayUrl, `/dots/${parsed.name}/logs?${qs}`, undefined, fetchImpl);
            if (!res.ok) {
              console.error(`dot "${parsed.name}" gone (HTTP ${res.status})`);
              return 1;
            }
            console.clear?.(), console.log(body);
            await new Promise((r) => setTimeout(r, 2000));
          }
        }
        const qs = new URLSearchParams();
        if (parsed.opts.n) qs.set('lines', String(parsed.opts.n));
        const { res, body } = await api(gatewayUrl, `/dots/${parsed.name}/logs${qs.size ? `?${qs}` : ''}`, undefined, fetchImpl);
        if (res.ok) { console.log(body); return 0; }
        console.error(`${res.status}: ${typeof body === 'string' ? body : body.reason}`);
        return 1;
      }
      default:
        return 1;
    }
  } catch (err) {
    if (err instanceof GatewayUnreachableError) {
      console.error(`error: ${err.reason}`);
      return 2;
    }
    throw err;
  }
}

// Thin main: usage errors exit 1 before any I/O. pathToFileURL keeps the
// entry-guard match working on win32 (backslash argv[1] vs file:// URL).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = await main(process.argv.slice(2));
  process.exit(code);
}
