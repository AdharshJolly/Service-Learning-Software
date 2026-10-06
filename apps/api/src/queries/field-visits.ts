import { schema, and, eq, inArray, isNull, sql } from '@service-learning/db';
import { db } from '../db';

type EvidenceRow = typeof schema.evidence.$inferSelect;
type VisitRow = typeof schema.fieldVisits.$inferSelect;

/** Public shape of evidence: never exposes the storage key or content hash. */
export function toEvidenceDto(e: EvidenceRow) {
  return {
    id: e.id, visitId: e.visitId, uploadedById: e.uploadedById, type: e.type, fileName: e.fileName, mimeType: e.mimeType,
    sizeBytes: e.sizeBytes, caption: e.caption, capturedAt: e.capturedAt, latitude: e.latitude, longitude: e.longitude,
    locationSource: e.locationSource, createdAt: e.createdAt,
  };
}

export async function visitsWithEvidence(visits: VisitRow[]) {
  if (visits.length === 0) return [];
  const ids = visits.map((v) => v.id);
  const [files, creators] = await Promise.all([
    db.select().from(schema.evidence).where(and(inArray(schema.evidence.visitId, ids), isNull(schema.evidence.deletedAt))).orderBy(schema.evidence.createdAt),
    db.select({ id: schema.studentProfiles.id, name: schema.studentProfiles.name }).from(schema.studentProfiles)
      .where(inArray(schema.studentProfiles.id, [...new Set(visits.map((v) => v.createdById))])),
  ]);
  const names = new Map(creators.map((c) => [c.id, c.name]));
  return visits.map((v) => ({
    ...v,
    createdByName: names.get(v.createdById) ?? null,
    evidence: files.filter((f) => f.visitId === v.id).map(toEvidenceDto),
  }));
}

/** A project's visits, most recent first (the order the field-visit list route has always returned). */
export async function listProjectVisits(projectId: string) {
  return db.select().from(schema.fieldVisits).where(eq(schema.fieldVisits.projectId, projectId))
    .orderBy(sql`${schema.fieldVisits.visitedAt} DESC`, sql`${schema.fieldVisits.createdAt} DESC`);
}

/** One visit with its project, unauthorized: the caller decides whether the actor may see it. */
export async function findVisitWithProject(visitId: string) {
  const [row] = await db.select({ visit: schema.fieldVisits, project: schema.projects })
    .from(schema.fieldVisits)
    .innerJoin(schema.projects, eq(schema.fieldVisits.projectId, schema.projects.id))
    .where(eq(schema.fieldVisits.id, visitId)).limit(1);
  return row;
}

/** One evidence row with its visit and project, unauthorized and including soft-deleted rows. */
export async function findEvidenceWithContext(evidenceId: string) {
  const [row] = await db.select({ evidence: schema.evidence, visit: schema.fieldVisits, project: schema.projects })
    .from(schema.evidence)
    .innerJoin(schema.fieldVisits, eq(schema.evidence.visitId, schema.fieldVisits.id))
    .innerJoin(schema.projects, eq(schema.fieldVisits.projectId, schema.projects.id))
    .where(eq(schema.evidence.id, evidenceId)).limit(1);
  return row;
}

export async function findProjectCommunity(projectId: string) {
  const [community] = await db.select().from(schema.communities).where(eq(schema.communities.projectId, projectId)).limit(1);
  return community;
}
