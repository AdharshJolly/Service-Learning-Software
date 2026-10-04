import { schema, eq, and, isNull } from '@service-learning/db';
import { db } from './db';
import { evaluateSession } from './security/session-state';
import { generateSessionToken, hashSessionToken } from './security/tokens';

export type SessionRow = typeof schema.sessions.$inferSelect;
export type UserRow = typeof schema.users.$inferSelect;

export { evaluateSession, type SessionState } from './security/session-state';

/** Throttle last_seen_at writes so reads don't turn into a write per request. */
const LAST_SEEN_RESOLUTION_MS = 60_000;

export async function createSession(userId: string, ttlMs: number, now: Date = new Date()) {
  const token = generateSessionToken();
  const [session] = await db.insert(schema.sessions).values({
    userId,
    tokenHash: hashSessionToken(token),
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + ttlMs),
  }).returning();
  if (!session) throw new Error('Failed to create session');
  return { token, session };
}

/**
 * Resolve a raw cookie token to a live session + the *current* user row from the database.
 * Returns null for unknown / revoked / expired sessions and for inactive users.
 */
export async function resolveSession(token: string, now: Date = new Date()): Promise<{ session: SessionRow; user: UserRow } | null> {
  const [row] = await db.select({ session: schema.sessions, user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(eq(schema.sessions.tokenHash, hashSessionToken(token)))
    .limit(1);
  if (!row) return null;
  if (evaluateSession(row.session, now) !== 'VALID') return null;
  if (row.user.status !== 'ACTIVE') return null;

  if (now.getTime() - row.session.lastSeenAt.getTime() > LAST_SEEN_RESOLUTION_MS) {
    await db.update(schema.sessions).set({ lastSeenAt: now }).where(eq(schema.sessions.id, row.session.id));
  }
  return row;
}

export async function revokeSession(sessionId: string, now: Date = new Date()): Promise<void> {
  await db.update(schema.sessions)
    .set({ revokedAt: now })
    .where(and(eq(schema.sessions.id, sessionId), isNull(schema.sessions.revokedAt)));
}
