export type PgErrorInfo = { code?: string; constraint_name?: string };

/**
 * The Postgres error behind a failed query. drizzle-orm >= 0.44 wraps driver errors in a DrizzleQueryError and keeps the
 * original postgres-js error on `cause`; older paths throw the driver error directly. Walks `cause` so both work.
 */
export function pgError(e: unknown): PgErrorInfo {
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur && typeof cur === 'object'; i++) {
    const o = cur as { code?: unknown; cause?: unknown } & PgErrorInfo;
    if (typeof o.code === 'string') return o;
    cur = o.cause;
  }
  return {};
}

/** True when a Postgres error is a foreign-key violation (23503). */
export function isForeignKeyViolation(e: unknown): boolean {
  return pgError(e).code === '23503';
}

/** True when a Postgres error is a unique violation (23505), optionally on one named constraint. */
export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  const p = pgError(e);
  return p.code === '23505' && (constraint === undefined || p.constraint_name === constraint);
}
