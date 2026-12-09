import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { sql as drizzleSql, type SQL } from 'drizzle-orm';
import * as schema from './schema';

/**
 * Create a database handle. The connection string is always supplied by the caller
 * (validated configuration) — there is intentionally no default database URL.
 */
export interface DbPoolOptions {
  max?: number;
  idleTimeoutSeconds?: number;
  connectTimeoutSeconds?: number;
  /** 0 disables the server-side statement timeout. */
  statementTimeoutMs?: number;
}

export function createDb(connectionString: string, options: DbPoolOptions = {}) {
  if (!connectionString) {
    throw new Error('A database connection string is required.');
  }
  const client = postgres(connectionString, {
    max: options.max,
    idle_timeout: options.idleTimeoutSeconds,
    connect_timeout: options.connectTimeoutSeconds,
    ...(options.statementTimeoutMs ? { connection: { statement_timeout: options.statementTimeoutMs } } : {}),
  });
  const db = drizzle(client, { schema });
  return { db, close: () => client.end({ timeout: 5 }) };
}

/** Apply the tracked SQL migrations in `migrationsFolder` (single source of truth for all callers). */
export async function runMigrations(db: Database, migrationsFolder: string): Promise<void> {
  await migrate(db, { migrationsFolder });
}

export type Database = ReturnType<typeof createDb>['db'];

export { schema };

// Re-export drizzle-orm helpers so all workspace consumers use the same module
export { eq, and, or, inArray, sql, ne, gt, lt, isNull, isNotNull, desc, asc, count, ilike } from 'drizzle-orm';

/**
 * Value for a jsonb column. Drizzle's jsonb mapper stringifies the value and postgres-js then encodes that string again,
 * so a plain value lands as a JSON *string*. Casting through text stores the real object/number.
 */
export const toJsonb = (value: unknown): SQL => drizzleSql`${JSON.stringify(value ?? null)}::text::jsonb`;
