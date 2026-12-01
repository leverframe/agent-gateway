/**
 * mountDots — express surface for the dot primitive.
 * Error → status map: 409 conflict, 404 unknown, 504 spawn timeout.
 */
import { DotError, NameConflictError, PortCollisionError, SpawnTimeoutError, UnknownDotError, ValidationError } from './errors.js';

function toPublic(dot) {
  const { name, id, state, port, host, pid, restarts, startedAt, createdAt, cmd, cwd, logFile } = dot;
  return { name, id, state, port, host, pid, restarts, startedAt, createdAt, cmd, cwd, logFile,
    endpoint: `http://${host}:${port}` };
}

export function mountDots(app, supervisor) {
  const unknownBody = (name) => ({
    error: 'UnknownDotError',
    reason: `unknown dot "${name}" (known: ${supervisor.store.list().map((d) => d.name).join(', ') || 'none'})`,
  });
  app.post('/dots/spawn', async (req, res) => {
    try {
      const { name, cmd, port, cwd, env, wait = true } = req.body ?? {};
      if (typeof name !== 'string' || name.length === 0) {
        throw new ValidationError('name is required and must be a non-empty string');
      }
      if (typeof cmd !== 'string' || cmd.length === 0) {
        throw new ValidationError('cmd is required and must be a non-empty string');
      }
      const dot = await supervisor.spawn({ name, cmd, port: port ?? null, cwd, env: env ?? {}, wait });
      res.status(201).json(toPublic(dot));
    } catch (err) {
      if (!(err instanceof DotError)) throw err;
      const status = err instanceof NameConflictError || err instanceof PortCollisionError ? 409
        : err instanceof SpawnTimeoutError ? 504 : 400; // default 400: future DotError subclasses land here — extend this map deliberately
      res.status(status).json({ error: err.name, reason: err.reason });
    }
  });

  app.get('/dots', (_req, res) => {
    res.json(supervisor.store.list().map(toPublic));
  });

  app.get('/dots/:name', (req, res) => {
    const dot = supervisor.store.get(req.params.name);
    if (!dot) return res.status(404).json(unknownBody(req.params.name));
    res.json(toPublic(dot));
  });

  app.delete('/dots/:name', async (req, res) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const killed = await supervisor.kill(req.params.name, { force });
      res.json({ killed: true, ...killed });
    } catch (err) {
      if (!(err instanceof UnknownDotError)) throw err;
      res.status(404).json({ error: err.name, reason: err.reason });
    }
  });

  app.get('/dots/:name/logs', (req, res) => {
    if (!supervisor.store.get(req.params.name)) {
      return res.status(404).json(unknownBody(req.params.name));
    }
    const lines = Math.max(1, Math.min(parseInt(req.query.lines || '50', 10) || 50, 500));
    res.type('text/plain').send(supervisor.tail(req.params.name, lines));
  });
}
