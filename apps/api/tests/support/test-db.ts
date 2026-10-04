import { createDb, runMigrations, sql } from '@service-learning/db';
import { fileURLToPath } from 'node:url';
import { assertTestDatabase, resetAndSeed } from './fixtures';

/** Create the *_test database if needed, apply the tracked migrations, and load fixtures. */
export async function prepareTestDatabase(databaseUrl: string): Promise<void> {
  assertTestDatabase(databaseUrl);
  const target = new URL(databaseUrl);
  const dbName = target.pathname.replace(/^\//, '');

  const admin = new URL(databaseUrl);
  admin.pathname = '/postgres';
  const { db: adminDb, close: closeAdmin } = createDb(admin.toString(), { max: 1 });
  try {
    const exists = await adminDb.execute(sql`SELECT 1 FROM pg_database WHERE datname = ${dbName}`);
    if (exists.length === 0) {
      await adminDb.execute(sql.raw(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`));
    }
  } finally {
    await closeAdmin();
  }

  const { db, close } = createDb(databaseUrl, { max: 1 });
  try {
    const migrationsFolder = fileURLToPath(new URL('../../../../packages/db/drizzle', import.meta.url));
    await runMigrations(db, migrationsFolder);
  } finally {
    await close();
  }
  await resetAndSeed(databaseUrl);
}
