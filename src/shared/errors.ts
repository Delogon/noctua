/**
 * Intentional, user-readable error message safe to forward across IPC boundaries.
 * Internal errors (SQLite, filesystem, stack traces) must not extend `UserError`
 * so `sanitizeIpcError` redacts them before they reach the renderer.
 */
export class UserError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UserError'
  }
}
