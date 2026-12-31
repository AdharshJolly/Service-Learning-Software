/**
 * Retention for sessions and invite/reset tokens. A row is deleted only once it has been unusable (expired, revoked or
 * consumed) for longer than the retention window. The audit log, which records what happened, is never touched.
 */
import { schema, lt, or } from '@service-learning/db';
import { db } from '../db';
import { logger } from '../observability/logger';

const RETENTION_DAYS = 30;
const SWEEP_MS = 86_400_000;

export async function purgeDeadAuthRecords(olderThanDays: number): Promise<{ sessions: number; tokens: number }> {
  const cutoff = new Date(Date.now() - olderThanDays * 86_400_000);
  const sessions = await db.delete(schema.sessions)
    .where(or(lt(schema.sessions.expiresAt, cutoff), lt(schema.sessions.revokedAt, cutoff)))
    .returning({ id: schema.sessions.id });
  const tokens = await db.delete(schema.accountTokens)
    .where(or(lt(schema.accountTokens.expiresAt, cutoff), lt(schema.accountTokens.usedAt, cutoff)))
    .returning({ id: schema.accountTokens.id });
  return { sessions: sessions.length, tokens: tokens.length };
}

/** Sweeps at process start and then daily (call once). Deleting is idempotent, so several instances are harmless. */
export function startAuthRetention(): () => void {
  const sweep = () => { void purgeDeadAuthRecords(RETENTION_DAYS).catch((error) => logger.error('auth_retention_failed', { error })); };
  sweep();
  const timer = setInterval(sweep, SWEEP_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
