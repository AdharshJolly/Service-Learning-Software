import { createHash, randomUUID } from 'node:crypto';
import { schema, eq, and, isNull, sql } from '@service-learning/db';
import {
  EVIDENCE_MAX_PER_VISIT, EVIDENCE_MAX_BYTES_BY_KIND, normalizeEvidenceMimeType, isUndeclaredMimeType, upsertCommunitySchema, createFieldVisitSchema, updateFieldVisitSchema, evidenceMetadataSchema,
} from '@service-learning/validation';
import { db } from '../../db';
import { HttpError } from '../../errors';
import { isRelatedToTeam, loadProjectForActor } from '../../access';
import type { UserRow } from '../../sessions';
import { canRecordFieldWork, canWriteCommunity } from '../../domain/field-work';
import { sniffEvidenceFile, safeDisplayFileName, declaredTypeMatches } from '../../domain/evidence-files';
import { sanitizeImageMetadata } from '../../domain/metadata-sanitizer';
import { enforceScan, getScanner, InfectedUploadError } from '../../malware';
import { emitSecurityEvent } from '../../observability/security-events';
import { logger } from '../../observability/logger';
import { getEvidenceStorage, newStorageKey } from '../../storage';
import { transactionWithEvents } from '../../notifications/recorder';
import type { Tx } from '../../notifications/recorder';
import { findEvidenceWithContext, findProjectCommunity, findVisitWithProject, listProjectVisits, toEvidenceDto, visitsWithEvidence } from '../../queries/field-visits';

/**
 * Field-visit, evidence and community use cases (Milestone L9; docs/field-visits-evidence.md). Relocated verbatim from the
 * route handlers: the same checks run in the same order, and transaction bodies, lock order (project, then visit or
 * community, then related rows), event emission and blob cleanup are unchanged. Every use case resolves the resource, then
 * the actor's relationship to its *team* through the project, in the database; no identifier from the URL is treated as
 * proof of access. Non-admins get one uniform 403 for "missing" and "not yours".
 */

type EvidenceRow = typeof schema.evidence.$inferSelect;
type VisitRow = typeof schema.fieldVisits.$inferSelect;
type ProjectRow = typeof schema.projects.$inferSelect;

/** Validated request bodies (the schema output, i.e. what the route's zValidator hands over). */
type UpsertCommunityInput = ReturnType<typeof upsertCommunitySchema.parse>;
type CreateFieldVisitInput = ReturnType<typeof createFieldVisitSchema.parse>;
type UpdateFieldVisitInput = ReturnType<typeof updateFieldVisitSchema.parse>;
type EvidenceMetadataInput = ReturnType<typeof evidenceMetadataSchema.parse>;

const forbidden = (user: UserRow) =>
  user.role === 'ADMIN' ? new HttpError(404, 'Not found', 'NOT_FOUND') : new HttpError(403, 'Forbidden', 'FORBIDDEN');

async function studentProfileId(user: UserRow): Promise<string> {
  const [profile] = await db.select({ id: schema.studentProfiles.id }).from(schema.studentProfiles)
    .where(eq(schema.studentProfiles.userId, user.id)).limit(1);
  if (!profile) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
  return profile.id;
}

/** visit -> project -> team relationship, resolved server-side. Unrelated/missing is uniform for non-admins. */
async function loadVisitForActor(user: UserRow, visitId: string): Promise<{ visit: VisitRow; project: ProjectRow }> {
  const row = await findVisitWithProject(visitId);
  if (!row) throw forbidden(user);
  if (!(await isRelatedToTeam(user, row.project.teamId))) throw forbidden(user);
  return row;
}

async function loadEvidenceForActor(user: UserRow, evidenceId: string) {
  const row = await findEvidenceWithContext(evidenceId);
  if (!row || !(await isRelatedToTeam(user, row.project.teamId))) throw forbidden(user);
  // Deleted evidence is gone for everyone, including the team (the row is retained for audit only).
  if (row.evidence.deletedAt) throw new HttpError(404, 'Not found', 'NOT_FOUND');
  return row;
}

/** Lock the project row (shared) inside a transaction and return its *current* status: a concurrent project
 *  transition (which updates the row) waits for us, so the status we checked cannot change under the write. */
async function lockProject(tx: Tx, projectId: string): Promise<ProjectRow> {
  const [project] = await tx.select().from(schema.projects).where(eq(schema.projects.id, projectId)).for('share');
  if (!project) throw new HttpError(404, 'Project not found', 'NOT_FOUND');
  return project;
}

function assertFieldWorkAllowed(project: ProjectRow) {
  if (!canRecordFieldWork(project.status)) {
    throw new HttpError(409, `Field visits and evidence can only be recorded while the project is IN_PROGRESS (it is ${project.status})`, 'FIELD_WORK_NOT_ALLOWED');
  }
}

// ---- Community (partner) details: 1:1 with the project, keyed by the project in the URL ----
export async function upsertCommunity(user: UserRow, projectId: string, body: UpsertCommunityInput) {
  const { project: seen, related } = await loadProjectForActor(user, projectId);
  if (user.role !== 'ADMIN' && !related) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

  const community = await transactionWithEvents(async (tx, emit) => {
    const project = await lockProject(tx, seen.id);
    const [existing] = await tx.select().from(schema.communities).where(eq(schema.communities.projectId, project.id)).for('update');
    const decision = canWriteCommunity(user, project.status, !!existing);
    if (!decision.ok) throw new HttpError(409, decision.message, decision.code);
    const values = { name: body.name, contactInfo: body.contactInfo, location: body.location };
    if (existing) {
      const [row] = await tx.update(schema.communities).set({ ...values, updatedAt: new Date() })
        .where(eq(schema.communities.id, existing.id)).returning();
      await emit({
        type: 'COMMUNITY_UPDATED', actorUserId: user.id, teamId: project.teamId, entityType: 'community', entityId: row!.id,
        // Every edit is its own event: a fresh key per occurrence, so two edits are two notifications and a retry of one is not possible.
        occurrenceKey: randomUUID(), payload: { projectId: project.id, projectTitle: project.title, communityName: row!.name },
      });
      return row!;
    }
    const [row] = await tx.insert(schema.communities).values({ projectId: project.id, ...values }).returning();
    await emit({
      type: 'COMMUNITY_ADDED', actorUserId: user.id, teamId: project.teamId, entityType: 'community', entityId: row!.id,
      occurrenceKey: row!.id, payload: { projectId: project.id, projectTitle: project.title, communityName: row!.name },
    });
    return row!;
  });
  logger.info('audit', { event: 'community.write', user: user.id, role: user.role, project: projectId, community: community.id });
  return community;
}

// ---- Field visits ----
export async function listFieldVisits(user: UserRow, projectId: string) {
  const { project, related } = await loadProjectForActor(user, projectId);
  if (!related) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
  const visits = await listProjectVisits(project.id);
  return visitsWithEvidence(visits);
}

async function findVisitReplay(tx: Tx, clientId: string, projectId: string, profileId: string) {
  const [saved] = await tx.select().from(schema.fieldVisits).where(eq(schema.fieldVisits.id, clientId)).limit(1);
  if (saved && (saved.projectId !== projectId || saved.createdById !== profileId)) {
    throw new HttpError(409, 'Visit could not be replayed', 'VISIT_SYNC_CONFLICT');
  }
  return saved;
}

export async function createFieldVisit(user: UserRow, projectId: string, body: CreateFieldVisitInput) {
  const { project: seen, related } = await loadProjectForActor(user, projectId);
  if (!related) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
  const profileId = await studentProfileId(user);

  const visit = await transactionWithEvents(async (tx, emit) => {
    const project = await lockProject(tx, seen.id);
    if (body.clientId) {
      const saved = await findVisitReplay(tx, body.clientId, project.id, profileId);
      if (saved) return saved;
    }
    assertFieldWorkAllowed(project);
    const [community] = await tx.select({ id: schema.communities.id }).from(schema.communities).where(eq(schema.communities.projectId, project.id)).limit(1);
    if (!community) throw new HttpError(409, 'Register the community/NGO for this project before recording visits', 'COMMUNITY_REQUIRED');
    const [row] = await tx.insert(schema.fieldVisits).values({
      ...(body.clientId ? { id: body.clientId } : {}),
      projectId: project.id, createdById: profileId, visitedAt: body.visitedAt, title: body.title, purpose: body.purpose, outcome: body.outcome,
    }).onConflictDoNothing({ target: schema.fieldVisits.id }).returning();
    if (!row) {
      // The shared project lock allows concurrent creates. The conflicting insert waits for the winner,
      // and a fresh statement can now read that committed visit.
      const saved = body.clientId && await findVisitReplay(tx, body.clientId, project.id, profileId);
      if (saved) return saved;
      throw new HttpError(409, 'Visit could not be replayed', 'VISIT_SYNC_CONFLICT');
    }
    await emit({
      type: 'FIELD_VISIT_RECORDED', actorUserId: user.id, teamId: project.teamId, entityType: 'field_visit', entityId: row!.id,
      occurrenceKey: row!.id, payload: { projectId: project.id, projectTitle: project.title, visitId: row!.id, visitTitle: row!.title },
    });
    return row!;
  });
  logger.info('audit', { event: 'field-visit.create', user: user.id, project: projectId, visit: visit.id });
  return visit;
}

export async function getFieldVisitDetail(user: UserRow, visitId: string) {
  const { visit, project } = await loadVisitForActor(user, visitId);
  const [detailed] = await visitsWithEvidence([visit]);
  const community = await findProjectCommunity(project.id);
  return {
    visit: detailed,
    project: { id: project.id, teamId: project.teamId, title: project.title, status: project.status },
    community: community ?? null,
    canRecord: canRecordFieldWork(project.status),
  };
}

export async function updateFieldVisit(user: UserRow, visitId: string, body: UpdateFieldVisitInput) {
  const { visit: seen } = await loadVisitForActor(user, visitId);

  const visit = await db.transaction(async (tx) => {
    const project = await lockProject(tx, seen.projectId);
    assertFieldWorkAllowed(project);
    const [row] = await tx.update(schema.fieldVisits).set({
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.purpose !== undefined ? { purpose: body.purpose } : {}),
      ...(body.outcome !== undefined ? { outcome: body.outcome || null } : {}),
      ...(body.visitedAt !== undefined ? { visitedAt: body.visitedAt } : {}),
      updatedAt: new Date(),
    }).where(eq(schema.fieldVisits.id, seen.id)).returning();
    return row!;
  });
  logger.info('audit', { event: 'field-visit.edit', user: user.id, visit: visitId });
  return visit;
}

// ---- Evidence ----
export type EvidenceUploadTarget = { visit: VisitRow; profileId: string };

/** Relationship and lifecycle are checked before the request body is even parsed. */
export async function authorizeEvidenceUpload(user: UserRow, visitId: string): Promise<EvidenceUploadTarget> {
  const { visit, project } = await loadVisitForActor(user, visitId);
  assertFieldWorkAllowed(project);
  const profileId = await studentProfileId(user);
  return { visit, profileId };
}

export type EvidenceUpload = {
  bytes: Uint8Array;
  fileName: string;
  /** The client-declared MIME type (may be empty or application/octet-stream); a real one must agree with the sniffed content. */
  declaredType: string;
  meta: EvidenceMetadataInput;
};

export async function storeEvidence(
  user: UserRow,
  target: EvidenceUploadTarget,
  upload: EvidenceUpload,
  opts: { requestId: string; malwareRequired: boolean },
) {
  const { visit, profileId } = target;
  const { bytes, fileName, declaredType, meta } = upload;
  const sniffed = sniffEvidenceFile(bytes, declaredType);
  if (!sniffed) {
    throw new HttpError(415, 'Unsupported file type. Allowed: photos (JPEG, PNG, WebP), PDF, video (WebM, MP4, MOV) and audio (WebM, Ogg, MP3, M4A, WAV)', 'UNSUPPORTED_FILE_TYPE');
  }
  // An empty or generic binary type is "not declared": the sniffed type stands. A real declared type must agree.
  // Within WebM or MP4 the audio/video half of a declared type is only a label; the tracks decided the sniffed type.
  if (!isUndeclaredMimeType(declaredType) && !declaredTypeMatches(normalizeEvidenceMimeType(declaredType), sniffed.mimeType)) {
    throw new HttpError(415, 'The file content does not match its declared type', 'UNSUPPORTED_FILE_TYPE');
  }
  const kindLimit = EVIDENCE_MAX_BYTES_BY_KIND[sniffed.type];
  if (bytes.length > kindLimit) {
    throw new HttpError(413, `${sniffed.type.charAt(0)}${sniffed.type.slice(1).toLowerCase()} files can be at most ${kindLimit / 1024 / 1024} MB`, 'FILE_TOO_LARGE');
  }

  // Scan the bytes exactly as received (stricter than scanning a stripped copy), then strip image
  // metadata, then hash/size the bytes that are actually stored. A scanner failure is never "clean"
  // when scanning is mandatory (enforceScan throws 503).
  try {
    const outcome = await enforceScan(getScanner(), opts.malwareRequired, { data: bytes, fileName });
    if (outcome.kind === 'skipped') logger.warn('malware_scan_skipped', { reason: outcome.reason, userId: user.id });
  } catch (err) {
    if (err instanceof InfectedUploadError) {
      emitSecurityEvent({ type: 'MALWARE_DETECTED', requestId: opts.requestId, userId: user.id, detail: { signature: err.signature, route: 'evidence_upload' } });
    }
    throw err;
  }
  const cleaned = sanitizeImageMetadata(sniffed.mimeType, bytes);
  const stored = cleaned.data;
  const contentSha256 = createHash('sha256').update(stored).digest('hex');
  const storageKey = newStorageKey();
  const storage = getEvidenceStorage();

  // Blob first, row second: the database never references a missing object. A failed insert removes the blob.
  await storage.put(storageKey, stored, { expectedSha256: contentSha256 });
  let row: EvidenceRow;
  try {
    row = await transactionWithEvents(async (tx, emit) => {
      const lockedProject = await lockProject(tx, visit.projectId);
      assertFieldWorkAllowed(lockedProject);
      // Row lock on the visit serializes concurrent uploads so the per-visit cap cannot be overshot.
      await tx.select({ id: schema.fieldVisits.id }).from(schema.fieldVisits).where(eq(schema.fieldVisits.id, visit.id)).for('update');
      if (meta.clientId) {
        const [saved] = await tx.select().from(schema.evidence).where(eq(schema.evidence.id, meta.clientId)).limit(1);
        if (saved) {
          if (saved.visitId === visit.id && saved.uploadedById === profileId && !saved.deletedAt && saved.contentSha256 === contentSha256) return saved;
          throw new HttpError(409, 'Evidence could not be replayed', 'EVIDENCE_SYNC_CONFLICT');
        }
      }
      const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.evidence)
        .where(and(eq(schema.evidence.visitId, visit.id), isNull(schema.evidence.deletedAt)));
      if (n >= EVIDENCE_MAX_PER_VISIT) throw new HttpError(409, `A visit can have at most ${EVIDENCE_MAX_PER_VISIT} evidence files`, 'EVIDENCE_LIMIT_REACHED');
      const [created] = await tx.insert(schema.evidence).values({
        ...(meta.clientId ? { id: meta.clientId } : {}),
        visitId: visit.id, uploadedById: profileId, type: sniffed.type, fileName: safeDisplayFileName(fileName),
        mimeType: sniffed.mimeType, sizeBytes: stored.length, contentSha256, storageKey,
        caption: meta.caption ?? null, capturedAt: meta.capturedAt ?? null,
        latitude: meta.latitude ?? null, longitude: meta.longitude ?? null, locationSource: meta.locationSource ?? null,
      }).onConflictDoNothing({ target: schema.evidence.id }).returning();
      if (!created) throw new HttpError(409, 'Evidence could not be replayed', 'EVIDENCE_SYNC_CONFLICT');
      await emit({
        type: 'EVIDENCE_UPLOADED', actorUserId: user.id, teamId: lockedProject.teamId, entityType: 'evidence', entityId: created!.id,
        occurrenceKey: created!.id, payload: { projectId: lockedProject.id, projectTitle: lockedProject.title, visitId: visit.id, visitTitle: visit.title, evidenceId: created!.id },
      });
      return created!;
    });
  } catch (err) {
    await storage.delete(storageKey).catch(() => logger.error('orphaned_evidence_blob', { storageKey }));
    throw err;
  }
  if (row.storageKey !== storageKey) {
    await storage.delete(storageKey).catch(() => logger.error('orphaned_evidence_blob', { storageKey }));
    return toEvidenceDto(row);
  }
  logger.info('audit', { event: 'evidence.upload', user: user.id, visit: visit.id, evidence: row.id, bytes: row.sizeBytes });
  return toEvidenceDto(row);
}

export async function readEvidenceFile(user: UserRow, evidenceId: string) {
  const { evidence: e } = await loadEvidenceForActor(user, evidenceId);
  const bytes = await getEvidenceStorage().get(e.storageKey);
  if (!bytes) {
    logger.error('evidence_blob_missing', { evidence: e.id });
    throw new HttpError(404, 'File not found', 'NOT_FOUND');
  }
  return { bytes, mimeType: e.mimeType, fileName: e.fileName };
}

export async function deleteEvidence(user: UserRow, evidenceId: string): Promise<void> {
  const { evidence: seen, project: seenProject } = await loadEvidenceForActor(user, evidenceId);
  // Students: only their own upload, only while field work is open. Admins: moderation at any time.
  if (user.role === 'STUDENT' && seen.uploadedById !== (await studentProfileId(user))) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');

  await transactionWithEvents(async (tx, emit) => {
    const project = await lockProject(tx, seenProject.id);
    if (user.role === 'STUDENT') assertFieldWorkAllowed(project);
    const [row] = await tx.update(schema.evidence).set({ deletedAt: new Date(), deletedByUserId: user.id })
      .where(and(eq(schema.evidence.id, seen.id), isNull(schema.evidence.deletedAt))).returning({ id: schema.evidence.id });
    if (!row) throw new HttpError(404, 'Not found', 'NOT_FOUND');
    await emit({
      type: 'EVIDENCE_DELETED', actorUserId: user.id, teamId: project.teamId, entityType: 'evidence', entityId: seen.id,
      occurrenceKey: seen.id, payload: { projectId: project.id, projectTitle: project.title, visitId: seen.visitId, evidenceId: seen.id },
    });
  });
  // The record is retained (audit); the bytes are not. Failure here leaves an unreachable blob, never a dangling reference.
  await getEvidenceStorage().delete(seen.storageKey).catch(() => logger.error('evidence_blob_delete_failed', { evidence: seen.id }));
  logger.info('audit', { event: 'evidence.delete', user: user.id, role: user.role, evidence: seen.id });
}
