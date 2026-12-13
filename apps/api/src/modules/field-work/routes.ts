import type { Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { zValidator } from '@hono/zod-validator';
import {
  uuidParamSchema, upsertCommunitySchema, createFieldVisitSchema, updateFieldVisitSchema, evidenceMetadataSchema,
  EVIDENCE_MAX_BYTES,
} from '@service-learning/validation';
import { HttpError } from '../../errors';
import { rateLimitByUser } from '../../rate-limit/middleware';
import { inflightByteBudget } from '../../rate-limit/inflight';
import type { Env } from '../../shared/env';
import type { ValidationHook } from '../../shared/validation-hook';
import type { AppContext } from '../../shared/app-context';
import {
  upsertCommunity, listFieldVisits, createFieldVisit, getFieldVisitDetail, updateFieldVisit,
  authorizeEvidenceUpload, storeEvidence, readEvidenceFile, deleteEvidence,
} from './service';

/**
 * Field visits, evidence and the project's community (Milestone F; docs/field-visits-evidence.md). Transport only: path/body/
 * multipart parsing and response construction. Resource authorization, lifecycle rules, locking and transactions live in
 * ./service (Milestone L9).
 */
type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
  ctx: AppContext;
};

/** Bodies for one evidence upload: the largest file plus a little headroom for multipart framing. */
const EVIDENCE_MAX_BODY_BYTES = EVIDENCE_MAX_BYTES + 64 * 1024;
/**
 * Memory all evidence uploads may hold at once. Staging caps the API container at 300 MiB, so this keeps
 * about half of it for everything else: one 50 MB video (counted twice: raw body and decoded copy) plus
 * photos alongside it; further uploads wait for a 503 with Retry-After.
 */
const EVIDENCE_INFLIGHT_BUDGET_BYTES = 150 * 1024 * 1024;

export function registerFieldWorkRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook, ctx }: Deps) {
  const evidenceUploadBudget = inflightByteBudget({ budgetBytes: EVIDENCE_INFLIGHT_BUDGET_BYTES, maxRequestBytes: EVIDENCE_MAX_BODY_BYTES });

  // ---- Community (partner) details: 1:1 with the project, keyed by the project in the URL ----
  app.put('/api/projects/:id/community', authMiddleware, roleMiddleware(['STUDENT', 'ADMIN']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', upsertCommunitySchema, validationHook),
    async (c) => {
      const { id: projectId } = c.req.valid('param');
      const community = await upsertCommunity(c.get('user'), projectId, c.req.valid('json'));
      return c.json({ community });
    });

  // ---- Field visits ----
  app.get('/api/projects/:id/field-visits', authMiddleware, zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id: projectId } = c.req.valid('param');
    return c.json({ visits: await listFieldVisits(c.get('user'), projectId) });
  });

  app.post('/api/projects/:id/field-visits', authMiddleware, roleMiddleware(['STUDENT']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', createFieldVisitSchema, validationHook),
    async (c) => {
      const { id: projectId } = c.req.valid('param');
      const visit = await createFieldVisit(c.get('user'), projectId, c.req.valid('json'));
      return c.json({ visit });
    });

  app.get('/api/field-visits/:id', authMiddleware, zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await getFieldVisitDetail(c.get('user'), id));
  });

  app.patch('/api/field-visits/:id', authMiddleware, roleMiddleware(['STUDENT']),
    zValidator('param', uuidParamSchema, validationHook), zValidator('json', updateFieldVisitSchema, validationHook),
    async (c) => {
      const { id } = c.req.valid('param');
      const visit = await updateFieldVisit(c.get('user'), id, c.req.valid('json'));
      return c.json({ visit });
    });

  // ---- Evidence ----
  app.post('/api/field-visits/:id/evidence', authMiddleware, roleMiddleware(['STUDENT']), rateLimitByUser('upload'),
    zValidator('param', uuidParamSchema, validationHook),
    // Reserve memory before any body byte is read; refuse with 503 + Retry-After when too much is in flight.
    evidenceUploadBudget,
    // Streaming size cap (does not trust Content-Length).
    bodyLimit({ maxSize: EVIDENCE_MAX_BODY_BYTES, onError: (c) => c.json({ error: 'File is too large', code: 'FILE_TOO_LARGE' }, 413) }),
    async (c) => {
      const { id: visitId } = c.req.valid('param');
      const user = c.get('user');
      // Relationship and lifecycle are checked before the body is even parsed.
      const target = await authorizeEvidenceUpload(user, visitId);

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
      const extra = Object.keys(form).filter((k) => !['file', 'clientId', 'caption', 'capturedAt', 'latitude', 'longitude', 'locationSource'].includes(k));
      const num = (k: string) => (text(k) === undefined ? undefined : Number(text(k)));
      const parsed = evidenceMetadataSchema.safeParse({
        clientId: text('clientId'), caption: text('caption'), capturedAt: text('capturedAt'), latitude: num('latitude'), longitude: num('longitude'),
        locationSource: text('locationSource'), ...Object.fromEntries(extra.map((k) => [k, true])),
      });
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
        return c.json({ error: issues[0]?.message ?? 'Validation failed', code: 'VALIDATION_FAILED', issues }, 400);
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const evidence = await storeEvidence(
        user, target,
        { bytes, fileName: file.name, declaredType: file.type, meta: parsed.data },
        { requestId: c.get('requestId'), malwareRequired: ctx.config.malware.required },
      );
      return c.json({ evidence });
    });

  app.get('/api/evidence/:id/file', authMiddleware, zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id } = c.req.valid('param');
    const { bytes, mimeType, fileName } = await readEvidenceFile(c.get('user'), id);
    // Always a download, never rendered in the API origin; type comes from the server-detected value.
    return new Response(bytes, {
      headers: {
        'Content-Type': mimeType,
        'Content-Length': String(bytes.length),
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      },
    });
  });

  app.delete('/api/evidence/:id', authMiddleware, roleMiddleware(['STUDENT', 'ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id } = c.req.valid('param');
    await deleteEvidence(c.get('user'), id);
    return c.json({ success: true });
  });
}
