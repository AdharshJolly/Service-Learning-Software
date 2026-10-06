import type { Context, Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { schema, eq, and, isNull, sql, desc, count } from '@service-learning/db';
import { notificationListQuerySchema } from '@service-learning/validation';
import { db } from '../db';
import { HttpError } from '../errors';
import type { Env } from '../app';
import { notificationHub } from './hub';
import { toNotificationDto } from './recorder';

/**
 * Notification REST API (Milestone K; docs/notifications.md). Every query is scoped to the authenticated user's id, which
 * comes from the session and never from the URL or body, so there is no identifier an attacker can swap (no IDOR surface):
 * another user's notification is indistinguishable from a missing one (404). Roles are irrelevant: everyone has an inbox.
 */
type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, c: Context) => Response | undefined;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new HttpError(404, 'Not found', 'NOT_FOUND');

/**
 * Keyset cursor over (created_at, id), newest first. The timestamp travels as Postgres' own text rendering
 * (microsecond precision): a JS Date would truncate to milliseconds and could skip or repeat rows that share one.
 */
export function encodeCursor(createdAtText: string, id: string): string {
  return Buffer.from(`${createdAtText}|${id}`, 'utf8').toString('base64url');
}
export function decodeCursor(raw: string): { createdAt: string; id: string } | null {
  let text: string;
  try {
    text = Buffer.from(raw, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const [createdAt, id, extra] = text.split('|');
  if (extra !== undefined || !createdAt || !id || !UUID.test(id)) return null;
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/.test(createdAt)) return null;
  return { createdAt, id };
}

export function registerNotificationRoutes(app: Hono<Env>, { authMiddleware, validationHook }: Deps) {
  app
    .get('/api/notifications', authMiddleware, zValidator('query', notificationListQuerySchema, validationHook), async (c) => {
      const user = c.get('user');
      const { limit, cursor, unreadOnly } = c.req.valid('query');
      const after = cursor === undefined ? null : decodeCursor(cursor);
      if (cursor !== undefined && !after) throw new HttpError(400, 'Invalid cursor', 'VALIDATION_FAILED');

      const n = schema.notifications;
      const conditions = [eq(n.recipientUserId, user.id)];
      if (unreadOnly) conditions.push(isNull(n.readAt));
      if (after) conditions.push(sql`(${n.createdAt}, ${n.id}) < (${after.createdAt}::timestamptz, ${after.id}::uuid)`);

      const rows = await db
        .select({ row: n, createdAtText: sql<string>`${n.createdAt}::text` })
        .from(n)
        .where(and(...conditions))
        .orderBy(desc(n.createdAt), desc(n.id))
        .limit(limit + 1);

      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      const nextCursor = rows.length > limit && last ? encodeCursor(last.createdAtText, last.row.id) : null;
      return c.json({ notifications: page.map((r) => toNotificationDto(r.row)), nextCursor });
    })

    .get('/api/notifications/unread-count', authMiddleware, async (c) => {
      const user = c.get('user');
      const [row] = await db
        .select({ value: count() })
        .from(schema.notifications)
        .where(and(eq(schema.notifications.recipientUserId, user.id), isNull(schema.notifications.readAt)));
      return c.json({ unreadCount: Number(row?.value ?? 0) });
    })

    .post('/api/notifications/read-all', authMiddleware, async (c) => {
      const user = c.get('user');
      const updated = await db
        .update(schema.notifications)
        .set({ readAt: new Date() })
        .where(and(eq(schema.notifications.recipientUserId, user.id), isNull(schema.notifications.readAt)))
        .returning({ id: schema.notifications.id });
      if (updated.length > 0) notificationHub.publish(user.id, { type: 'read-all' });
      return c.json({ updated: updated.length, unreadCount: 0 });
    })

    .post('/api/notifications/:id/read', authMiddleware, async (c) => {
      const user = c.get('user');
      const id = c.req.param('id');
      if (!UUID.test(id)) throw notFound();
      const n = schema.notifications;
      const [updated] = await db
        .update(n)
        .set({ readAt: new Date() })
        .where(and(eq(n.id, id), eq(n.recipientUserId, user.id), isNull(n.readAt)))
        .returning({ id: n.id });
      if (!updated) {
        // Already read (idempotent success) or not this user's: the second case must look exactly like "missing".
        const [owned] = await db.select({ id: n.id }).from(n).where(and(eq(n.id, id), eq(n.recipientUserId, user.id))).limit(1);
        if (!owned) throw notFound();
      } else {
        notificationHub.publish(user.id, { type: 'read', id });
      }
      const [unread] = await db.select({ value: count() }).from(n).where(and(eq(n.recipientUserId, user.id), isNull(n.readAt)));
      return c.json({ id, unreadCount: Number(unread?.value ?? 0) });
    });
}
