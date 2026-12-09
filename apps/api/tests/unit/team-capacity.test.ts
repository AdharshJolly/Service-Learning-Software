import { describe, it, expect } from 'vitest';
import { schema } from '@service-learning/db';
import { assertTeamHasRoom, describeFill, readTeamSizeSettings } from '../../src/modules/accounts/settings';
import type { Tx } from '../../src/modules/accounts/tx';

/** A transaction stub: settings reads return `settings`, member reads return `memberCount` rows. */
function fakeTx(settings: { key: string; value: unknown }[], memberCount: number): Tx {
  const members = Array.from({ length: memberCount }, (_, i) => ({ studentId: `s${i}` }));
  return {
    select: () => ({
      from: (table: unknown) => ({
        where: async () => (table === schema.appSettings ? settings : members),
      }),
    }),
  } as unknown as Tx;
}

const limits = (min: unknown, max: unknown) => [
  { key: 'min_team_size', value: min },
  { key: 'max_team_size', value: max },
];

describe('describeFill', () => {
  const s = { minTeamSize: 2, maxTeamSize: 4 };

  it('flags a team below the minimum as incomplete', () => {
    expect(describeFill(1, s)).toEqual({ size: 1, min: 2, max: 4, incomplete: true, full: false, overLimit: false });
  });

  it('treats the minimum as complete and the maximum as full', () => {
    expect(describeFill(2, s)).toMatchObject({ incomplete: false, full: false });
    expect(describeFill(4, s)).toMatchObject({ full: true, overLimit: false });
  });

  it('flags a team over the maximum', () => {
    expect(describeFill(5, s)).toMatchObject({ full: true, overLimit: true });
  });
});

describe('readTeamSizeSettings', () => {
  it('reads stored limits', async () => {
    expect(await readTeamSizeSettings(fakeTx(limits(3, 8), 0))).toEqual({ minTeamSize: 3, maxTeamSize: 8 });
  });

  it('falls back to 2 and 6 for missing or malformed values', async () => {
    expect(await readTeamSizeSettings(fakeTx([], 0))).toEqual({ minTeamSize: 2, maxTeamSize: 6 });
    expect(await readTeamSizeSettings(fakeTx(limits('3', 0), 0))).toEqual({ minTeamSize: 2, maxTeamSize: 6 });
    expect(await readTeamSizeSettings(fakeTx(limits(2.5, -1), 0))).toEqual({ minTeamSize: 2, maxTeamSize: 6 });
  });
});

describe('assertTeamHasRoom', () => {
  it('returns the current size when the addition fits', async () => {
    expect(await assertTeamHasRoom(fakeTx(limits(2, 4), 3), 't1')).toBe(3);
    expect(await assertTeamHasRoom(fakeTx(limits(2, 4), 1), 't1', 3)).toBe(1);
  });

  it('throws 409 TEAM_FULL when the addition would pass the maximum', async () => {
    await expect(assertTeamHasRoom(fakeTx(limits(2, 4), 4), 't1')).rejects.toMatchObject({ status: 409, code: 'TEAM_FULL' });
    await expect(assertTeamHasRoom(fakeTx(limits(2, 4), 2), 't1', 3)).rejects.toThrow('Team is full (maximum 4 students)');
  });

  it('uses the default maximum of 6 when none is stored', async () => {
    expect(await assertTeamHasRoom(fakeTx([], 5), 't1')).toBe(5);
    await expect(assertTeamHasRoom(fakeTx([], 6), 't1')).rejects.toMatchObject({ code: 'TEAM_FULL' });
  });
});
