import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { rateLimitByUser } from './rate-limit/middleware';
import { createHash, randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import { schema, eq, and, inArray, isNull, sql } from '@service-learning/db';
import {
  uuidParamSchema, upsertCommunitySchema, createFieldVisitSchema, updateFieldVisitSchema, evidenceMetadataSchema,
  EVIDENCE_MAX_BYTES, EVIDENCE_MAX_PER_VISIT,
} from '@service-learning/validation';
import { db } from './db';
import { HttpError } from './errors';
import { isRelatedToTeam, loadProjectForActor } from './access';
import type { UserRow } from './sessions';
import { canRecordFieldWork, canWriteCommunity } from './domain/field-work';
import { sniffEvidenceFile, safeDisplayFileName } from './domain/evidence-files';
import { sanitizeImageMetadata } from './domain/metadata-sanitizer';
import { enforceScan, getScanner, InfectedUploadError } from './malware';
import { getConfig } from './config';
import { emitSecurityEvent } from './observability/security-events';
import { logger } from './observability/logger';
import { getEvidenceStorage, newStorageKey } from './storage';
import { transactionWithEvents } from './notifications/recorder';

/**
 * Field visits, evidence and the project's community (Milestone F; docs/field-visits-evidence.md).
 * Every route resolves the resource, then the actor's relationship to its *team* through the project, in the
 * database; no identifier from the body (there are none) or URL is treated as proof of access. Existence
 * policy matches the rest of the API: non-admins get one uniform 403 for "missing" and "not yours".
 */

import type { Env } from './app';
type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, c: Context) => Response | undefined;
};

type EvidenceRow = typeof schema.evidence.$inferSelect;
type VisitRow = typeof schema.fieldVisits.$inferSelect;
type ProjectRow = typeof schema.projects.$inferSelect;

/** Public shape of evidence: never exposes the storage key or content hash. */
export function toEvidenceDto(e: EvidenceRow) {
  return {
    id: e.id, visitId: e.visitId, uploadedById: e.uploadedById, type: e.type, fileName: e.fileName, mimeType: e.mimeType,
    sizeBytes: e.sizeBytes, caption: e.caption, capturedAt: e.capturedAt, latitude: e.latitude, longitude: e.longitude,
    locationSource: e.locationSource, createdAt: e.createdAt,
  };
}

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
  const [row] = await db.select({ visit: schema.fieldVisits, project: schema.projects })
    .from(schema.fieldVisits)
    .innerJoin(schema.projects, eq(schema.fieldVisits.projectId, schema.projects.id))
    .where(eq(schema.fieldVisits.id, visitId)).limit(1);
  if (!row) throw forbidden(user);
  if (!(await isRelatedToTeam(user, row.project.teamId))) throw forbidden(user);
  return row;
}

async function loadEvidenceForActor(user: UserRow, evidenceId: string) {
  const [row] = await db.select({ evidence: schema.evidence, visit: schema.fieldVisits, project: schema.projects })
    .from(schema.evidence)
    .innerJoin(schema.fieldVisits, eq(schema.evidence.visitId, schema.fieldVisits.id))
    .innerJoin(schema.projects, eq(schema.fieldVisits.projectId, schema.projects.id))
    .where(eq(schema.evidence.id, evidenceId)).limit(1);
  if (!row || !(await isRelatedToTeam(user, row.project.teamId))) throw forbidden(user);
  // Deleted evidence is gone for everyone, including the team (the row is retained for audit only).
  if (row.evidence.deletedAt) throw new HttpError(404, 'Not found', 'NOT_FOUND');
  return row;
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

/** Lock the project row (shared) inside a transaction and return its *current* status: a concurrent project
 *  transition (which updates the row) waits for us, so the status we checked cannot change under the write. */
async function lockProject(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], projectId: string): Promise<ProjectRow> {
  const [project] = await tx.select().from(schema.projects).where(eq(schema.projects.id, projectId)).for('share');
  if (!project) throw new HttpError(404, 'Project not found', 'NOT_FOUND');
  return project;
}

function assertFieldWorkAllowed(project: ProjectRow) {
  if (!canRecordFieldWork(project.status)) {
    throw new HttpError(409, `Field visits and evidence can only be recorded while the project is IN_PROGRESS (it is ${project.status})`, 'FIELD_WORK_NOT_ALLOWED');
  }
}

export function registerFieldWorkRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  // ---- Community (partner) details: 1:1 with the project, keyed by the project in the URL ----
  app.put('/api/projects/:id/community', authMiddleware, roleMiddleware(['STUDENT', 'ADMIN']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', upsertCommunitySchema, validationHook),
    async (c) => {
      const { id: projectId } = c.req.valid('param');
      const body = c.req.valid('json');
      const user = c.get('user');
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
      return c.json({ community });
    });

  // ---- Field visits ----
  app.get('/api/projects/:id/field-visits', authMiddleware, zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id: projectId } = c.req.valid('param');
    const user = c.get('user');
    const { project, related } = await loadProjectForActor(user, projectId);
    if (!related) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
    const visits = await db.select().from(schema.fieldVisits).where(eq(schema.fieldVisits.projectId, project.id))
      .orderBy(sql`${schema.fieldVisits.visitedAt} DESC`, sql`${schema.fieldVisits.createdAt} DESC`);
    return c.json({ visits: await visitsWithEvidence(visits) });
  });

  app.post('/api/projects/:id/field-visits', authMiddleware, roleMiddleware(['STUDENT']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', createFieldVisitSchema, validationHook),
    async (c) => {
      const { id: projectId } = c.req.valid('param');
      const body = c.req.valid('json');
      const user = c.get('user');
      const { project: seen, related } = await loadProjectForActor(user, projectId);
      if (!related) throw new HttpError(403, 'Forbidden', 'FORBIDDEN');
      const profileId = await studentProfileId(user);

      const visit = await transactionWithEvents(async (tx, emit) => {
        const project = await lockProject(tx, seen.id);
        assertFieldWorkAllowed(project);
        const [community] = await tx.select({ id: schema.communities.id }).from(schema.communities).where(eq(schema.communities.projectId, project.id)).limit(1);
        if (!community) throw new HttpError(409, 'Register the community/NGO for this project before recording visits', 'COMMUNITY_REQUIRED');
        const [row] = await tx.insert(schema.fieldVisits).values({
          projectId: project.id, createdById: profileId, visitedAt: body.visitedAt, title: body.title, purpose: body.purpose, outcome: body.outcome,
        }).returning();
        await emit({
          type: 'FIELD_VISIT_RECORDED', actorUserId: user.id, teamId: project.teamId, entityType: 'field_visit', entityId: row!.id,
          occurrenceKey: row!.id, payload: { projectId: project.id, projectTitle: project.title, visitId: row!.id, visitTitle: row!.title },
        });
        return row!;
      });
      logger.info('audit', { event: 'field-visit.create', user: user.id, project: projectId, visit: visit.id });
      return c.json({ visit });
    });

  app.get('/api/field-visits/:id', authMiddleware, zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id } = c.req.valid('param');
    const { visit, project } = await loadVisitForActor(c.get('user'), id);
    const [detailed] = await visitsWithEvidence([visit]);
    const [community] = await db.select().from(schema.communities).where(eq(schema.communities.projectId, project.id)).limit(1);
    return c.json({
      visit: detailed,
      project: { id: project.id, teamId: project.teamId, title: project.title, status: project.status },
      community: community ?? null,
      canRecord: canRecordFieldWork(project.status),
    });
  });

  app.patch('/api/field-visits/:id', authMiddleware, roleMiddleware(['STUDENT']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', updateFieldVisitSchema, validationHook),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const user = c.get('user');
      const { visit: seen } = await loadVisitForActor(user, id);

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
      logger.info('audit', { event: 'field-visit.edit', user: user.id, visit: id });
      return c.json({ visit });
    });

  // ---- Evidence ----
  app.post('/api/field-visits/:id/evidence', authMiddleware, roleMiddleware(['STUDENT']), rateLimitByUser('upload'),
    zValidator('param', uuidParamSchema, validationHook),
    // Streaming size cap (does not trust Content-Length); a little headroom for multipart framing.
    bodyLimit({ maxSize: EVIDENCE_MAX_BYTES + 64 * 1024, onError: (c) => c.json({ error: 'File is too large', code: 'FILE_TOO_LARGE' }, 413) }),
    async (c) => {
      const { id: visitId } = c.req.valid('param');
      const user = c.get('user');
      // Relationship and lifecycle are checked before the body is even parsed.
      const { visit, project } = await loadVisitForActor(user, visitId);
      assertFieldWorkAllowed(project);
      const profileId = await studentProfileId(user);

      let form: Record<string, string | File>;
      try {
        form = (await c.req.parseBody()) as Record<string, string | File>;
      } catch {
        throw new HttpError(400, 'Expected a multipart/form-data upload with a "file" field', 'FILE_REQUIRED');
      }
      const file = form.file;
      if (!(file instanceof File) || file.size === 0) throw new HttpError(400, 'A non-empty "file" field is required', 'FILE_REQUIRED');
      if (file.size > EVIDENCE_MAX_BYTES) throw new HttpError(413, `File exceeds ${EVIDENCE_MAX_BYTES / 1024 / 1024} MB`, 'FILE_TOO_LARGE');

      const text = (k: string) => (typeof form[k] === 'string' && (form[k] as string).trim() !== '' ? (form[k] as string).trim() : undefined);
      const extra = Object.keys(form).filter((k) => !['file', 'caption', 'capturedAt', 'latitude', 'longitude', 'locationSource'].includes(k));
      const num = (k: string) => (text(k) === undefined ? undefined : Number(text(k)));
      const parsed = evidenceMetadataSchema.safeParse({
        caption: text('caption'), capturedAt: text('capturedAt'), latitude: num('latitude'), longitude: num('longitude'),
        locationSource: text('locationSource'), ...Object.fromEntries(extra.map((k) => [k, true])),
      });
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
        return c.json({ error: issues[0]?.message ?? 'Validation failed', code: 'VALIDATION_FAILED', issues }, 400);
      }
      const meta = parsed.data;

      const bytes = new Uint8Array(await file.arrayBuffer());
      const sniffed = sniffEvidenceFile(bytes);
      if (!sniffed) throw new HttpError(415, 'Unsupported file type. Allowed: JPEG, PNG, WebP, PDF', 'UNSUPPORTED_FILE_TYPE');
      if (file.type && file.type !== sniffed.mimeType) {
        throw new HttpError(415, 'The file content does not match its declared type', 'UNSUPPORTED_FILE_TYPE');
      }

      // Scan the bytes exactly as received (stricter than scanning a stripped copy), then strip image
      // metadata, then hash/size the bytes that are actually stored. A scanner failure is never "clean"
      // when scanning is mandatory (enforceScan throws 503).
      try {
        const outcome = await enforceScan(getScanner(), getConfig().malware.required, { data: bytes, fileName: file.name });
        if (outcome.kind === 'skipped') logger.warn('malware_scan_skipped', { reason: outcome.reason, userId: user.id });
      } catch (err) {
        if (err instanceof InfectedUploadError) {
          emitSecurityEvent({ type: 'MALWARE_DETECTED', requestId: c.get('requestId'), userId: user.id, detail: { signature: err.signature, route: 'evidence_upload' } });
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
          const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.evidence)
            .where(and(eq(schema.evidence.visitId, visit.id), isNull(schema.evidence.deletedAt)));
          if (n >= EVIDENCE_MAX_PER_VISIT) throw new HttpError(409, `A visit can have at most ${EVIDENCE_MAX_PER_VISIT} evidence files`, 'EVIDENCE_LIMIT_REACHED');
          const [created] = await tx.insert(schema.evidence).values({
            visitId: visit.id, uploadedById: profileId, type: sniffed.type, fileName: safeDisplayFileName(file.name),
            mimeType: sniffed.mimeType, sizeBytes: stored.length, contentSha256, storageKey,
            caption: meta.caption ?? null, capturedAt: meta.capturedAt ?? null,
            latitude: meta.latitude ?? null, longitude: meta.longitude ?? null, locationSource: meta.locationSource ?? null,
          }).returning();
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
      logger.info('audit', { event: 'evidence.upload', user: user.id, visit: visit.id, evidence: row.id, bytes: row.sizeBytes });
      return c.json({ evidence: toEvidenceDto(row) });
    });

  app.get('/api/evidence/:id/file', authMiddleware, zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id } = c.req.valid('param');
    const { evidence: e } = await loadEvidenceForActor(c.get('user'), id);
    const bytes = await getEvidenceStorage().get(e.storageKey);
    if (!bytes) {
      logger.error('evidence_blob_missing', { evidence: e.id });
      throw new HttpError(404, 'File not found', 'NOT_FOUND');
    }
    // Always a download, never rendered in the API origin; type comes from the server-detected value.
    return new Response(bytes, {
      headers: {
        'Content-Type': e.mimeType,
        'Content-Length': String(bytes.length),
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(e.fileName)}`,
      },
    });
  });

  app.delete('/api/evidence/:id', authMiddleware, roleMiddleware(['STUDENT', 'ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id } = c.req.valid('param');
    const user = c.get('user');
    const { evidence: seen, project: seenProject } = await loadEvidenceForActor(user, id);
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
        occurrenceKey: seen.id, payload: { projectId: project.id, projectTitle: project.title, evidenceId: seen.id },
      });
    });
    // The record is retained (audit); the bytes are not. Failure here leaves an unreachable blob, never a dangling reference.
    await getEvidenceStorage().delete(seen.storageKey).catch(() => logger.error('evidence_blob_delete_failed', { evidence: seen.id }));
    logger.info('audit', { event: 'evidence.delete', user: user.id, role: user.role, evidence: seen.id });
    return c.json({ success: true });
  });
}
