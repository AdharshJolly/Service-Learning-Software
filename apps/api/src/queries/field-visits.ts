import { schema, and, inArray, isNull } from '@service-learning/db';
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
