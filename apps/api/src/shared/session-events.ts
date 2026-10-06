import { emitSecurityEvent } from '../observability/security-events';

/**
 * Session/authentication events as the application layer sees them (Milestone L6). Use cases depend on this port rather
 * than on the concrete security-event sink, so the event type, payload and ordering stay in one place. Every method is
 * fire-and-forget and never throws (emitSecurityEvent isolates failing sinks); callers emit after the mutation they describe.
 */
export interface SessionEvents {
  loginSucceeded(e: { requestId: string; userId: string; ip: string }): void;
  loginFailed(e: { requestId: string; userId?: string; ip: string; reason: 'unknown_user' | 'bad_password' | 'inactive' }): void;
  loggedOut(e: { requestId: string; userId: string; ip: string }): void;
  sessionRevoked(e: { requestId?: string; userId: string; detail: Record<string, unknown> }): void;
}

/** Default adapter: forwards to the security-event sinks (structured logs today). */
export const securitySessionEvents: SessionEvents = {
  loginSucceeded: ({ requestId, userId, ip }) => emitSecurityEvent({ type: 'LOGIN_SUCCESS', requestId, userId, ip }),
  loginFailed: ({ requestId, userId, ip, reason }) => emitSecurityEvent({ type: 'LOGIN_FAILURE', requestId, userId, ip, detail: { reason } }),
  loggedOut: ({ requestId, userId, ip }) => emitSecurityEvent({ type: 'LOGOUT', requestId, userId, ip }),
  sessionRevoked: ({ requestId, userId, detail }) => emitSecurityEvent({ type: 'SESSION_REVOKED', requestId, userId, detail }),
};
