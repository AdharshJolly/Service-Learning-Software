import type { Hono, MiddlewareHandler } from 'hono';
import { rateLimitByUser } from './rate-limit/middleware';
import { zValidator } from '@hono/zod-validator';
import { createReportSchema, uuidParamSchema, REPORT_FORMATS, type ReportFormat } from '@service-learning/validation';
import { HttpError } from './errors';
import type { UserRow } from './sessions';
import { enqueueReportJob, getReportJob } from './reporting/jobs';
import { createReport, getReport, getReportFile } from './reporting/service';
import type { Env } from './shared/env';
import type { ValidationHook } from './shared/validation-hook';
import { logger } from './observability/logger';

/**
 * Report routes (Milestone I; docs/reporting.md, ADR 19-21).
 *   POST /api/reports            create an immutable snapshot + artifacts (201; 200 when an idempotency key replays one)
 *   GET  /api/reports/:id        metadata only (never the snapshot payload, never storage paths/keys)
 *   GET  /api/reports/:id/file   ?format=PDF|PPTX  streams one artifact as an attachment
 * Roles FACULTY and ADMIN only; students and anonymous callers never reach the handlers. There is deliberately no
 * PATCH/PUT/DELETE: a report never changes (a newer state means a new report). Scope ids in the body are requests that
 * the service resolves against the caller's own relationships before any data is read.
 */
type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

const dto = (r: Awaited<ReturnType<typeof getReport>>) => ({ report: r });

export function registerReportRoutes(app: Hono<Env>, { authMiddleware, roleMiddleware, validationHook }: Deps) {
  app.post('/api/reports', authMiddleware, roleMiddleware(['FACULTY', 'ADMIN']), rateLimitByUser('report'), zValidator('json', createReportSchema, validationHook), async (c) => {
    const user = c.get('user') as UserRow;
    const { report, replay } = await createReport(user, c.req.valid('json'));
    return c.json({ ...dto(report), idempotentReplay: replay }, replay ? 200 : 201);
  });

  // Registered before /:id so "jobs" is never parsed as a report id.
  app.post('/api/reports/jobs', authMiddleware, roleMiddleware(['FACULTY', 'ADMIN']), rateLimitByUser('report'), zValidator('json', createReportSchema, validationHook), async (c) => {
    return c.json({ job: await enqueueReportJob(c.get('user') as UserRow, c.req.valid('json')) }, 202);
  });

  app.get('/api/reports/jobs/:id', authMiddleware, roleMiddleware(['FACULTY', 'ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    return c.json({ job: await getReportJob(c.get('user') as UserRow, c.req.valid('param').id) });
  });

  app.get('/api/reports/:id',authMiddleware, roleMiddleware(['FACULTY', 'ADMIN']), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id } = c.req.valid('param');
    return c.json(dto(await getReport(c.get('user') as UserRow, id)));
  });

  app.get('/api/reports/:id/file', authMiddleware, roleMiddleware(['FACULTY', 'ADMIN']), rateLimitByUser('expensiveRead'), zValidator('param', uuidParamSchema, validationHook), async (c) => {
    const { id } = c.req.valid('param');
    const format = (c.req.query('format') ?? '').toUpperCase();
    if (!(REPORT_FORMATS as readonly string[]).includes(format)) {
      throw new HttpError(400, `format must be one of ${REPORT_FORMATS.join(', ')}`, 'REPORT_FORMAT_UNSUPPORTED');
    }
    const user = c.get('user') as UserRow;
    const file = await getReportFile(user, id, format as ReportFormat);
    logger.info('audit', { event: 'report.download', user: user.id, report: id, format: format });
    // Always a download, never rendered in the API origin; the type comes from the stored artifact record.
    return new Response(file.bytes, {
      headers: {
        'Content-Type': file.mimeType,
        'Content-Length': String(file.bytes.length),
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
      },
    });
  });
}
