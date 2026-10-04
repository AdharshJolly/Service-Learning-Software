import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as schema from './schema';

/**
 * Create a database handle. The connection string is always supplied by the caller
 * (validated configuration) — there is intentionally no default database URL.
 */
export function createDb(connectionString: string, options: { max?: number } = {}) {
  if (!connectionString) {
    throw new Error('A database connection string is required.');
  }
  const client = postgres(connectionString, { max: options.max });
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
export { eq, and, or, inArray, sql, ne, gt, lt, isNull, desc } from 'drizzle-orm';
