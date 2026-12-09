import { schema, eq, inArray, toJsonb } from '@service-learning/db';
import { HttpError } from '../../errors';
import type { Tx } from './tx';

export const DEFAULT_MIN_TEAM_SIZE = 2;
export const DEFAULT_MAX_TEAM_SIZE = 6;

export interface TeamSizeSettings { minTeamSize: number; maxTeamSize: number }

const asPositiveInt = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : fallback);

/** Reads the team size limits; missing or malformed rows fall back to the defaults (min 2, max 6). */
export async function readTeamSizeSettings(tx: Tx): Promise<TeamSizeSettings> {
  const rows = await tx.select().from(schema.appSettings).where(inArray(schema.appSettings.key, ['min_team_size', 'max_team_size']));
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  return {
    minTeamSize: asPositiveInt(byKey.get('min_team_size'), DEFAULT_MIN_TEAM_SIZE),
    maxTeamSize: asPositiveInt(byKey.get('max_team_size'), DEFAULT_MAX_TEAM_SIZE),
  };
}

export async function writeTeamSizeSettings(tx: Tx, s: TeamSizeSettings, updatedBy: string): Promise<void> {
  const now = new Date();
  const entries = [['min_team_size', s.minTeamSize], ['max_team_size', s.maxTeamSize]] as const;
  await Promise.all(entries.map(([key, n]) => {
    const value = toJsonb(n);
    return tx.insert(schema.appSettings).values({ key, value, updatedBy, updatedAt: now })
      .onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedBy, updatedAt: now } });
  }));
}

export interface TeamFill { size: number; min: number; max: number; incomplete: boolean; full: boolean; overLimit: boolean }

export const describeFill = (size: number, s: TeamSizeSettings): TeamFill => ({
  size, min: s.minTeamSize, max: s.maxTeamSize,
  incomplete: size < s.minTeamSize, full: size >= s.maxTeamSize, overLimit: size > s.maxTeamSize,
});

/**
 * Throws 409 TEAM_FULL when adding `adding` more members would exceed the maximum. The caller must already hold the team
 * row lock so the count cannot change underneath it. Returns the current size before the addition.
 */
export async function assertTeamHasRoom(tx: Tx, teamId: string, adding = 1): Promise<number> {
  const [{ maxTeamSize }, members] = await Promise.all([
    readTeamSizeSettings(tx),
    tx.select({ studentId: schema.teamMembers.studentId }).from(schema.teamMembers).where(eq(schema.teamMembers.teamId, teamId)),
  ]);
  if (members.length + adding > maxTeamSize) {
    throw new HttpError(409, `Team is full (maximum ${maxTeamSize} students)`, 'TEAM_FULL');
  }
  return members.length;
}
