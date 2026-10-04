export type SessionState = 'VALID' | 'REVOKED' | 'EXPIRED';

/** Pure session-state evaluation (unit-testable without a database). */
export function evaluateSession(
  session: { expiresAt: Date; revokedAt: Date | null },
  now: Date = new Date(),
): SessionState {
  if (session.revokedAt) return 'REVOKED';
  if (session.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  return 'VALID';
}
