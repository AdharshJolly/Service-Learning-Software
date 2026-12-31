import { describe, it, expect, beforeAll } from 'vitest';
import { schema } from '@service-learning/db';
import { db } from '../../src/db';
import { purgeDeadAuthRecords } from '../../src/maintenance/purge-auth';
import { resetAndSeed, FX } from '../support/fixtures';

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
});

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);
const hash = (c: string) => c.repeat(64);

describe('auth record retention', () => {
  it('deletes only rows that have been unusable for longer than the window', async () => {
    await db.delete(schema.sessions);
    await db.delete(schema.accountTokens);
    const userId = FX.users.spare.id;
    await db.insert(schema.sessions).values([
      { userId, tokenHash: hash('a'), expiresAt: at(1) },
      { userId, tokenHash: hash('b'), expiresAt: at(-1) },
      { userId, tokenHash: hash('c'), expiresAt: at(-40) },
      { userId, tokenHash: hash('d'), expiresAt: at(1), revokedAt: at(-40) },
    ]);
    await db.insert(schema.accountTokens).values([
      { userId, purpose: 'INVITE', tokenHash: hash('e'), expiresAt: at(1) },
      { userId, purpose: 'INVITE', tokenHash: hash('f'), expiresAt: at(-1) },
      { userId, purpose: 'RESET', tokenHash: hash('g'), expiresAt: at(-40) },
      { userId, purpose: 'RESET', tokenHash: hash('h'), expiresAt: at(1), usedAt: at(-40) },
    ]);

    expect(await purgeDeadAuthRecords(30)).toEqual({ sessions: 2, tokens: 2 });
    expect((await db.select().from(schema.sessions)).map((r) => r.tokenHash).sort()).toEqual([hash('a'), hash('b')]);
    expect((await db.select().from(schema.accountTokens)).map((r) => r.tokenHash).sort()).toEqual([hash('e'), hash('f')]);
  });
});
