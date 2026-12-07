/**
 * Report generation and retrieval (Milestone I; docs/reporting.md, ADR 19-21).
 *
 *   authenticate -> authorize role -> resolve scope against the caller's own relationships -> [idempotency lookup]
 *   -> snapshot transaction (REPEATABLE READ, READ ONLY) -> build immutable snapshot -> render every format FROM THAT
 *   SNAPSHOT -> store blobs (server-generated keys) -> insert report + artifact rows in one transaction.
 *
 * Blob first, row second (as for evidence): the database never references a missing object, and any failure after a blob
 * was written removes it. Generation is synchronous: the artifacts are small and deterministic; a queue is future work
 * (docs/reporting.md "Future asynchronous generation").
 */
import { createHash, randomUUID } from 'node:crypto';
import { schema, eq, and, sql } from '@service-learning/db';
import { db } from '../db';
import { HttpError } from '../errors';
import { isRelatedToTeam } from '../access';
import { compareCodePoint } from '../domain/compare';
import type { UserRow } from '../sessions';
import { getReportStorage, newReportStorageKey, type ArtifactStorage } from '../storage';
import {
  buildFacultyPayload, buildTeamPayload, REPORT_RENDERER_VERSION, REPORT_SCHEMA_VERSION,
  type ReportFormat, type ReportScope, type ReportSnapshot, type ReportType,
} from '../domain/reporting';
import { canonicalJson } from './canonical';
import { ReportTooLargeError } from './layout';
import { readCutoff, readFacultyReportInput, readTeamReportInput, ScopeGoneError } from './read-model';
import { rendererFor } from './renderers';
import { isolationAvailable, RenderTimeoutError, runInWorker } from './isolation';
import { logger } from '../observability/logger';

export interface CreateReportRequest {
  reportType: ReportType;
  teamId?: string;
  facultyId?: string;
  formats?: ReportFormat[];
  idempotencyKey?: string;
}

export interface ReportDto {
  id: string;
  reportType: ReportType;
  scope: ReportScope;
  generatedAt: Date;
  generatedBy: { role: 'FACULTY' | 'ADMIN'; name: string };
  dataCutoff: Date;
  schemaVersion: number;
  rendererVersion: number;
  artifacts: { format: ReportFormat; mimeType: string; sizeBytes: number; contentSha256: string }[];
}

export interface ReportDeps { storage?: ArtifactStorage; now?: () => Date }

export const MIME: Record<ReportFormat, string> = {
  PDF: 'application/pdf',
  PPTX: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const EXTENSION: Record<ReportFormat, string> = { PDF: 'pdf', PPTX: 'pptx' };
const DEFAULT_FORMATS: ReportFormat[] = ['PDF', 'PPTX'];

// ---- errors (stable codes; same existence policy as the rest of the API: non-admins cannot tell "missing" from "not yours") ----
const accessDenied = () => new HttpError(403, 'You do not have access to this report', 'REPORT_ACCESS_DENIED');
const notFound = (user: UserRow) => (user.role === 'ADMIN' ? new HttpError(404, 'Report not found', 'REPORT_NOT_FOUND') : accessDenied());
const scopeInvalid = (user: UserRow) => (user.role === 'ADMIN' ? new HttpError(404, 'The requested report scope does not exist', 'REPORT_SCOPE_INVALID') : accessDenied());
const renderTimeoutMs = () => (Number(process.env.REPORT_RENDER_TIMEOUT_MS) > 0 ? Number(process.env.REPORT_RENDER_TIMEOUT_MS) : 60_000);
/**
 * Under Bun the render runs in a Worker that is terminated on timeout, so even a synchronous loop is stopped. Elsewhere
 * (Node-based test runners) it falls back to Promise.race, which bounds the wait but cannot interrupt the renderer.
 */
async function renderArtifact(snapshot: ReportSnapshot, format: ReportFormat): Promise<Uint8Array> {
  if (isolationAvailable()) {
    try {
      return await runInWorker<Uint8Array>(new URL('./render-worker.ts', import.meta.url), { snapshot, format }, renderTimeoutMs());
    } catch (err) {
      if ((err as Error).name === 'ReportTooLargeError') throw new ReportTooLargeError();
      throw err;
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = Promise.resolve(rendererFor(snapshot.schemaVersion, format)(snapshot));
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new RenderTimeoutError('render timed out')), renderTimeoutMs()); })]);
  } finally {
    clearTimeout(timer);
  }
}
const generationFailed = () => new HttpError(500, 'The report could not be generated', 'REPORT_GENERATION_FAILED');
const artifactNotFound = () => new HttpError(404, 'Report artifact not found', 'REPORT_ARTIFACT_NOT_FOUND');

// ---- hashing ----------------------------------------------------------------------------------------------------
const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
/** jsonb values come back parsed or as text depending on driver configuration; accept both. */
const asJson = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));

// ---- scope resolution (server-side; the client's ids are requests, never proof) -----------------------------------------
type ResolvedScope = { reportType: 'TEAM'; teamId: string; teamName: string } | { reportType: 'FACULTY'; facultyProfileId: string | null };

async function ownFacultyProfile(user: UserRow) {
  const [f] = await db.select({ id: schema.facultyProfiles.id, name: schema.facultyProfiles.name }).from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, user.id)).limit(1);
  return f ?? null;
}

export async function resolveScope(user: UserRow, req: CreateReportRequest): Promise<ResolvedScope> {
  if (req.reportType === 'TEAM') {
    const [team] = req.teamId ? await db.select({ id: schema.teams.id, name: schema.teams.name }).from(schema.teams).where(eq(schema.teams.id, req.teamId)).limit(1) : [];
    // Missing and unrelated are indistinguishable to non-admins; admins are related to every team.
    if (!team || !(await isRelatedToTeam(user, team.id))) throw scopeInvalid(user);
    return { reportType: 'TEAM', teamId: team.id, teamName: team.name };
  }
  if (user.role === 'ADMIN') {
    if (!req.facultyId) return { reportType: 'FACULTY', facultyProfileId: null };
    const [f] = await db.select({ id: schema.facultyProfiles.id }).from(schema.facultyProfiles).where(eq(schema.facultyProfiles.id, req.facultyId)).limit(1);
    if (!f) throw scopeInvalid(user);
    return { reportType: 'FACULTY', facultyProfileId: f.id };
  }
  const own = await ownFacultyProfile(user);
  // A faculty member can only ever report on their own scope: omitting facultyId means "mine", anything else is denied.
  if (!own || (req.facultyId && req.facultyId !== own.id)) throw accessDenied();
  return { reportType: 'FACULTY', facultyProfileId: own.id };
}

async function generatorIdentity(user: UserRow): Promise<{ role: 'FACULTY' | 'ADMIN'; name: string }> {
  if (user.role === 'ADMIN') return { role: 'ADMIN', name: 'Administrator' };
  const own = await ownFacultyProfile(user);
  if (!own) throw accessDenied();
  return { role: 'FACULTY', name: own.name };
}

// ---- reading ------------------------------------------------------------------------------------------------------
type ReportHead = {
  id: string; reportType: ReportType; teamId: string | null; facultyId: string | null; generatedAt: Date; dataCutoff: Date;
  schemaVersion: number; rendererVersion: number; requestFingerprint: string; scope: unknown; generatedBy: unknown;
};

/** Everything except the (large) snapshot payload; scope and generatedBy are extracted from the snapshot in SQL. */
async function loadHead(reportId: string): Promise<ReportHead | null> {
  const [row] = await db.select({
    id: schema.reports.id, reportType: schema.reports.reportType, teamId: schema.reports.teamId, facultyId: schema.reports.facultyId,
    generatedAt: schema.reports.generatedAt, dataCutoff: schema.reports.dataCutoff, schemaVersion: schema.reports.schemaVersion,
    rendererVersion: schema.reports.rendererVersion, requestFingerprint: schema.reports.requestFingerprint,
    scope: sql<unknown>`${schema.reports.snapshot} -> 'scope'`, generatedBy: sql<unknown>`${schema.reports.snapshot} -> 'generatedBy'`,
  }).from(schema.reports).where(eq(schema.reports.id, reportId)).limit(1);
  return row ?? null;
}

async function toDto(head: ReportHead): Promise<ReportDto> {
  const artifacts = await db.select({ format: schema.reportArtifacts.format, mimeType: schema.reportArtifacts.mimeType, sizeBytes: schema.reportArtifacts.sizeBytes, contentSha256: schema.reportArtifacts.contentSha256 })
    .from(schema.reportArtifacts).where(eq(schema.reportArtifacts.reportId, head.id)).orderBy(schema.reportArtifacts.format);
  return {
    id: head.id, reportType: head.reportType, scope: asJson<ReportScope>(head.scope), generatedAt: head.generatedAt,
    generatedBy: asJson<ReportDto['generatedBy']>(head.generatedBy), dataCutoff: head.dataCutoff,
    schemaVersion: head.schemaVersion, rendererVersion: head.rendererVersion, artifacts,
  };
}

/** Authorization is re-evaluated on every read against the caller's *current* relationships (an unassigned faculty member loses access). */
async function authorizeAccess(user: UserRow, head: ReportHead): Promise<void> {
  if (user.role === 'ADMIN') return;
  if (head.reportType === 'TEAM') {
    if (head.teamId && (await isRelatedToTeam(user, head.teamId))) return;
  } else if (head.facultyId) {
    const own = await ownFacultyProfile(user);
    if (own && own.id === head.facultyId) return;
  }
  throw accessDenied();
}

async function loadAuthorizedHead(user: UserRow, reportId: string): Promise<ReportHead> {
  const head = await loadHead(reportId);
  if (!head) throw notFound(user);
  await authorizeAccess(user, head);
  return head;
}

export async function getReport(user: UserRow, reportId: string): Promise<ReportDto> {
  return toDto(await loadAuthorizedHead(user, reportId));
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export async function getReportFile(user: UserRow, reportId: string, format: ReportFormat, deps: ReportDeps = {}): Promise<{ bytes: Uint8Array; mimeType: string; fileName: string; artifactSize: number }> {
  const head = await loadAuthorizedHead(user, reportId);
  const [artifact] = await db.select().from(schema.reportArtifacts)
    .where(and(eq(schema.reportArtifacts.reportId, head.id), eq(schema.reportArtifacts.format, format))).limit(1);
  if (!artifact) throw artifactNotFound();
  const bytes = await (deps.storage ?? getReportStorage()).get(artifact.storageKey);
  // Missing or altered bytes are an operational fault, reported without detail: the client only learns there is no artifact.
  if (!bytes || bytes.length !== artifact.sizeBytes || sha256(bytes) !== artifact.contentSha256) {
    logger.error('report_artifact_unavailable', { report: head.id, format });
    throw artifactNotFound();
  }
  const scope = asJson<ReportScope>(head.scope);
  let subject: string;
  if (scope.kind === 'TEAM') subject = slug(scope.teamName);
  else subject = scope.facultyName ? slug(scope.facultyName) : 'all-teams';
  const day = head.generatedAt.toISOString().slice(0, 10).replaceAll('-', '');
  const fileName = `${head.reportType === 'TEAM' ? 'team' : 'faculty'}-report-${subject || 'report'}-${day}.${EXTENSION[format]}`;
  return { bytes, mimeType: artifact.mimeType, fileName, artifactSize: artifact.sizeBytes };
}

// ---- generation -----------------------------------------------------------------------------------------------------
function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint_name?: string };
  return e?.code === '23505' && e.constraint_name === constraint;
}

async function findByIdempotencyKey(userId: string, key: string): Promise<ReportHead | null> {
  const [row] = await db.select({ id: schema.reports.id }).from(schema.reports)
    .where(and(eq(schema.reports.generatedByUserId, userId), eq(schema.reports.idempotencyKey, key))).limit(1);
  return row ? loadHead(row.id) : null;
}

/** A key may be replayed only with the same request. Reusing it for something else is a client bug, reported as a conflict. */
async function replay(head: ReportHead, fingerprint: string): Promise<{ report: ReportDto; replay: true }> {
  if (head.requestFingerprint !== fingerprint) {
    throw new HttpError(409, 'This idempotency key was already used for a different report request', 'IDEMPOTENCY_KEY_REUSED');
  }
  return { report: await toDto(head), replay: true };
}

type StoredArtifact = { format: ReportFormat; mimeType: string; sizeBytes: number; contentSha256: string; storageKey: string };

function requestFingerprint(resolved: ResolvedScope, formats: ReportFormat[]): string {
  return sha256(canonicalJson({
    type: resolved.reportType, team: resolved.reportType === 'TEAM' ? resolved.teamId : null,
    faculty: resolved.reportType === 'FACULTY' ? resolved.facultyProfileId : null, formats,
  }));
}

// ---- the snapshot boundary ---------------------------------------------------------------------------------------
// One REPEATABLE READ, READ ONLY transaction: every query below sees the same committed state, so the payload is
// internally consistent even though writers keep committing. The first statement fixes the snapshot and reads the clock.
async function takeSnapshot(
  user: UserRow, resolved: ResolvedScope, id: { reportId: string; generatedAt: Date; generatedBy: Awaited<ReturnType<typeof generatorIdentity>> },
): Promise<ReportSnapshot> {
  try {
    return await db.transaction(async (tx) => {
      const cutoff = await readCutoff(tx);
      const meta = { reportId: id.reportId, generatedAt: id.generatedAt.toISOString(), generatedBy: id.generatedBy, dataCutoff: cutoff.toISOString(), schemaVersion: REPORT_SCHEMA_VERSION } as const;
      if (resolved.reportType === 'TEAM') {
        const { input, cycleId, cycleName, teamName } = await readTeamReportInput(tx, resolved.teamId, cutoff);
        return { ...meta, reportType: 'TEAM', scope: { kind: 'TEAM', teamId: resolved.teamId, teamName, cycleId, cycleName }, payload: buildTeamPayload(input) } satisfies ReportSnapshot;
      }
      const { input, facultyName } = await readFacultyReportInput(tx, resolved.facultyProfileId, cutoff);
      return { ...meta, reportType: 'FACULTY', scope: { kind: 'FACULTY', facultyId: resolved.facultyProfileId, facultyName }, payload: buildFacultyPayload(input) } satisfies ReportSnapshot;
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  } catch (err) {
    if (err instanceof ScopeGoneError) throw scopeInvalid(user); // deleted between authorization and snapshot
    logger.error('report_snapshot_failed', { error: err });
    throw generationFailed();
  }
}

/** Render every requested format FROM THE SAME SNAPSHOT. `stored` collects written keys so a failure can clean them up. */
async function renderAndStore(snapshot: ReportSnapshot, formats: ReportFormat[], storage: ArtifactStorage, stored: string[]): Promise<StoredArtifact[]> {
  const artifacts: StoredArtifact[] = [];
  for (const format of formats) {
    const bytes = await renderArtifact(snapshot, format);
    const storageKey = newReportStorageKey();
    await storage.put(storageKey, bytes);
    stored.push(storageKey);
    artifacts.push({ format, mimeType: MIME[format], sizeBytes: bytes.length, contentSha256: sha256(bytes), storageKey });
  }
  return artifacts;
}

async function persistReport(p: {
  user: UserRow; snapshot: ReportSnapshot; artifacts: StoredArtifact[]; reportId: string; generatedAt: Date;
  teamId: string | null; facultyId: string | null; key: string | null; fingerprint: string;
}): Promise<void> {
  const { user, snapshot, artifacts, reportId } = p;
  await db.transaction(async (tx) => {
    await tx.insert(schema.reports).values({
      id: reportId, reportType: snapshot.reportType, teamId: p.teamId, facultyId: p.facultyId, generatedByUserId: user.id,
      generatedAt: p.generatedAt, dataCutoff: new Date(snapshot.dataCutoff), schemaVersion: snapshot.schemaVersion, rendererVersion: REPORT_RENDERER_VERSION,
      // Cast via text: with a direct ::jsonb the driver JSON-encodes the parameter again and the column ends up holding a JSON *string*.
      snapshot: sql`${JSON.stringify(snapshot)}::text::jsonb`, snapshotSha256: sha256(canonicalJson(snapshot)), idempotencyKey: p.key, requestFingerprint: p.fingerprint,
    });
    await tx.insert(schema.reportArtifacts).values(artifacts.map((a) => ({ reportId, ...a })));
  });
}

function toGenerationError(err: unknown, reportId: string): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof RenderTimeoutError) return new HttpError(503, 'Report generation timed out', 'REPORT_GENERATION_TIMEOUT');
  if (err instanceof ReportTooLargeError) return new HttpError(422, 'The report is too large to generate', 'REPORT_GENERATION_FAILED');
  logger.error('report_generation_failed', { report: reportId, error: err });
  return generationFailed();
}

export async function createReport(user: UserRow, req: CreateReportRequest, deps: ReportDeps = {}): Promise<{ report: ReportDto; replay: boolean }> {
  const storage = deps.storage ?? getReportStorage();
  const resolved = await resolveScope(user, req);
  const formats = [...new Set(req.formats ?? DEFAULT_FORMATS)].sort(compareCodePoint) as ReportFormat[];
  const fingerprint = requestFingerprint(resolved, formats);
  const key = req.idempotencyKey ?? null;
  if (key) {
    const prior = await findByIdempotencyKey(user.id, key);
    if (prior) return replay(prior, fingerprint);
  }

  const generatedBy = await generatorIdentity(user);
  const reportId = randomUUID();
  const generatedAt = (deps.now ?? (() => new Date()))();
  const teamId = resolved.reportType === 'TEAM' ? resolved.teamId : null;
  const facultyId = resolved.reportType === 'FACULTY' ? resolved.facultyProfileId : null;
  const snapshot = await takeSnapshot(user, resolved, { reportId, generatedAt, generatedBy });

  const stored: string[] = [];
  try {
    const artifacts = await renderAndStore(snapshot, formats, storage, stored);
    await persistReport({ user, snapshot, artifacts, reportId, generatedAt, teamId, facultyId, key, fingerprint });
  } catch (err) {
    await Promise.allSettled(stored.map((k) => storage.delete(k)));
    // A concurrent request with the same key won the race: its report is the answer, ours is discarded.
    if (key && isUniqueViolation(err, 'reports_user_idempotency_key_unique')) {
      const prior = await findByIdempotencyKey(user.id, key);
      if (prior) return replay(prior, fingerprint);
    }
    throw toGenerationError(err, reportId);
  }

  logger.info('audit', { event: 'report.create', user: user.id, role: user.role, report: reportId, type: snapshot.reportType, scope: teamId ?? facultyId ?? 'all', formats: formats.join(',') });
  const head = await loadHead(reportId);
  if (!head) throw generationFailed();
  return { report: await toDto(head), replay: false };
}
