/** Typed dot errors. `.reason` is the CLI/HTTP-safe message; no silent failures. */
export class DotError extends Error {
  constructor(reason) {
    super(reason);
    this.name = this.constructor.name;
    this.reason = reason;
  }
}
export class NameConflictError extends DotError {}
export class ValidationError extends DotError {}
export class PortCollisionError extends DotError {}
export class SpawnTimeoutError extends DotError {}
export class CrashLoopError extends DotError {}
export class UnknownDotError extends DotError {}
export class StateCorruptError extends DotError {}
export class GatewayUnreachableError extends DotError {}
