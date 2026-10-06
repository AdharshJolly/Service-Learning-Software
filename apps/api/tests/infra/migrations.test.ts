import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, runMigrations, sql } from '@service-learning/db';
import { TEST_DATABASE_URL } from '../support/test-url';

const MIGRATIONS = fileURLToPath(new URL('../../../../packages/db/drizzle', import.meta.url));
const NAME = 'service_learning_migrate_test';

const urlFor = (dbName: string) => {
  const u = new URL(TEST_DATABASE_URL);
  u.pathname = `/${dbName}`;
  return u.toString();
};

async function admin<T>(fn: (db: ReturnType<typeof createDb>['db']) => Promise<T>): Promise<T> {
  const { db, close } = createDb(urlFor('postgres'), { max: 1 });
  try {
    return await fn(db);
  } finally {
    await close();
  }
}

async function recreate() {
  await admin(async (db) => {
    await db.execute(sql.raw(`DROP DATABASE IF EXISTS "${NAME}" WITH (FORCE)`));
    await db.execute(sql.raw(`CREATE DATABASE "${NAME}"`));
  });
}

async function inspect() {
  const { db, close } = createDb(urlFor(NAME), { max: 1 });
  try {
    const tables = (await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public'`)).map((r) => String(r.table_name));
    const indexes = (await db.execute(sql`select indexname from pg_indexes where schemaname = 'public'`)).map((r) => String(r.indexname));
    return { tables, indexes };
  } finally {
    await close();
  }
}

async function migrate(folder: string) {
  const { db, close } = createDb(urlFor(NAME), { max: 1 });
  try {
    await runMigrations(db, folder);
  } finally {
    await close();
  }
}

beforeAll(recreate);
afterAll(() => admin((db) => db.execute(sql.raw(`DROP DATABASE IF EXISTS "${NAME}" WITH (FORCE)`))).then(() => undefined));

describe('migrations', () => {
  it('apply cleanly to a fresh database and create the expected schema', async () => {
    await migrate(MIGRATIONS);
    const { tables, indexes } = await inspect();
    for (const t of ['users', 'sessions', 'evidence', 'reports', 'report_artifacts', 'field_visits', 'notifications', 'domain_events']) expect(tables).toContain(t);
    expect(indexes).toEqual(expect.arrayContaining(['evidence_storage_key_unique', 'report_artifacts_storage_key_unique']));
  });

  it('are idempotent: re-running on an up-to-date database changes nothing and does not fail', async () => {
    const before = await inspect();
    await migrate(MIGRATIONS);
    const after = await inspect();
    expect(after.tables.sort()).toEqual(before.tables.sort());
    expect(after.indexes.sort()).toEqual(before.indexes.sort());
  });

  it('upgrade an existing database: an older schema with data moves forward to the latest', async () => {
    await recreate();
    // Stage 1: an "older deployment" that only has the first migrations.
    const journalPath = join(MIGRATIONS, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: unknown[] };
    expect(journal.entries.length).toBeGreaterThan(3);
    const partial = await mkdtemp(join(tmpdir(), 'migrations-partial-'));
    await cp(MIGRATIONS, partial, { recursive: true });
    await writeFile(join(partial, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, 3) }));
    await migrate(partial);
    const old = await inspect();
    expect(old.tables).not.toContain('report_artifacts');

    // Existing data survives the upgrade.
    const seed = createDb(urlFor(NAME), { max: 1 });
    try {
      await seed.db.execute(sql`insert into users (email, password_hash, role) values ('upgrade@example.test', 'hash', 'ADMIN')`);
    } finally {
      await seed.close();
    }

    // Stage 2: deploy the latest code and migrate forward.
    await migrate(MIGRATIONS);
    const latest = await inspect();
    expect(latest.tables).toContain('report_artifacts');
    expect(latest.tables.length).toBeGreaterThan(old.tables.length);
    const check = createDb(urlFor(NAME), { max: 1 });
    try {
      const rows = await check.db.execute(sql`select email, role from users where email = 'upgrade@example.test'`);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ role: 'ADMIN' });
    } finally {
      await check.close();
    }
  });
});
