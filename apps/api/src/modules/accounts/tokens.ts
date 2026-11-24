import { schema, and, eq, isNull, gt } from '@service-learning/db';
import { generateSessionToken, hashSessionToken } from '../../security/tokens';
import type { Tx } from './tx';

export type AccountTokenPurpose = 'INVITE' | 'RESET';

/**
 * Issues a single-use token for a user. Any earlier unused token of the same purpose is invalidated first, so only the
 * newest emailed link works. Only the SHA-256 hash is stored; the raw token exists only in the returned value.
 */
export async function issueAccountToken(
  tx: Tx,
  input: { userId: string; purpose: AccountTokenPurpose; createdBy: string | null; ttlMs: number; now?: Date },
): Promise<{ token: string; expiresAt: Date }> {
  const now = input.now ?? new Date();
  await tx
    .update(schema.accountTokens)
    .set({ usedAt: now })
    .where(and(eq(schema.accountTokens.userId, input.userId), eq(schema.accountTokens.purpose, input.purpose), isNull(schema.accountTokens.usedAt)));
  const token = generateSessionToken();
  const expiresAt = new Date(now.getTime() + input.ttlMs);
  await tx.insert(schema.accountTokens).values({
    userId: input.userId,
    purpose: input.purpose,
    tokenHash: hashSessionToken(token),
    expiresAt,
    createdBy: input.createdBy,
  });
  return { token, expiresAt };
}

/**
 * Atomically consumes a token: the single UPDATE ... WHERE used_at IS NULL AND expires_at > now only matches once, so two
 * concurrent submissions cannot both succeed. Returns null for unknown, used or expired tokens (callers show one generic error).
 */
export async function consumeAccountToken(
  tx: Tx,
  rawToken: string,
  purposes: AccountTokenPurpose[],
  now: Date = new Date(),
): Promise<{ userId: string; purpose: AccountTokenPurpose } | null> {
  const [row] = await tx
    .update(schema.accountTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(schema.accountTokens.tokenHash, hashSessionToken(rawToken)),
        isNull(schema.accountTokens.usedAt),
        gt(schema.accountTokens.expiresAt, now),
      ),
    )
    .returning({ userId: schema.accountTokens.userId, purpose: schema.accountTokens.purpose });
  if (!row) return null;
  if (!purposes.includes(row.purpose)) throw new TokenPurposeMismatch();
  return row;
}

/** Thrown inside the transaction so a token of the wrong purpose is rolled back (left unused) rather than burned. */
export class TokenPurposeMismatch extends Error {
  constructor() {
    super('token purpose mismatch');
  }
}

export function buildAccountLink(frontendUrl: string, purpose: AccountTokenPurpose, token: string): string {
  const path = purpose === 'INVITE' ? '/accept-invite' : '/reset-password';
  return `${frontendUrl.replace(/\/$/, '')}${path}?token=${encodeURIComponent(token)}`;
}
