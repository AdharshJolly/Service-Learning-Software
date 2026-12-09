/** True when a Postgres error is a foreign-key violation (23503); drizzle/postgres-js may wrap it as `cause`. */
export function isForeignKeyViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === '23503' || err?.cause?.code === '23503';
}
