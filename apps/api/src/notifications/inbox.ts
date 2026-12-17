import { schema, inArray, eq, and, isNull, sql, desc, count } from '@service-learning/db';
import { db } from '../db';
import { HttpError } from '../errors';
import { notificationHub } from './hub';
import { toNotificationDto } from './recorder';

/**
 * The notification inbox use cases (Milestone L9; docs/notifications.md): list, unread count and mark-read. Every query is
 * scoped to the authenticated user's id, which comes from the session and never from the URL or body, so there is no
 * identifier an attacker can swap (no IDOR surface): another user's notification is indistinguishable from a missing one
 * (404). Roles are irrelevant: everyone has an inbox. Read-state changes are published to the user's open sockets after the
 * write, exactly as the route handlers did before they were moved here.
 */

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

function visibleTo(userId: string) {
  const n = schema.notifications;
  const d = schema.notificationDismissals;
  return and(eq(n.recipientUserId, userId), sql`not exists (select 1 from ${d} where ${d.notificationId} = ${n.id})`);
}

export async function listNotifications(userId: string, { limit, cursor, unreadOnly }: { limit: number; cursor?: string; unreadOnly?: boolean }) {
  const after = cursor === undefined ? null : decodeCursor(cursor);
  if (cursor !== undefined && !after) throw new HttpError(400, 'Invalid cursor', 'VALIDATION_FAILED');

  const n = schema.notifications;
  const conditions = [visibleTo(userId)];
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
  return { notifications: page.map((r) => toNotificationDto(r.row)), nextCursor };
}

export async function getUnreadCount(userId: string) {
  const [row] = await db
    .select({ value: count() })
    .from(schema.notifications)
    .where(and(visibleTo(userId), isNull(schema.notifications.readAt)));
  return { unreadCount: Number(row?.value ?? 0) };
}

export async function bulkNotifications(userId: string, action: 'read' | 'delete', ids: string[]) {
  const n = schema.notifications;
  const owned = and(visibleTo(userId), inArray(n.id, ids));
  const changed = action === 'delete'
    ? await db.insert(schema.notificationDismissals)
      .select(db.select({ notificationId: n.id, dismissedAt: sql<Date>`now()`.as('dismissed_at') }).from(n).where(owned))
      .onConflictDoNothing().returning({ id: schema.notificationDismissals.notificationId })
    : await db.update(n).set({ readAt: new Date() }).where(and(owned, isNull(n.readAt))).returning({ id: n.id });
  if (changed.length) notificationHub.publish(userId, { type: 'bulk', action, ids: changed.map(row => row.id) });
  return getUnreadCount(userId);
}

export async function markAllRead(userId: string) {
  const updated = await db
    .update(schema.notifications)
    .set({ readAt: new Date() })
    .where(and(visibleTo(userId), isNull(schema.notifications.readAt)))
    .returning({ id: schema.notifications.id });
  if (updated.length > 0) notificationHub.publish(userId, { type: 'read-all' });
  return { updated: updated.length, unreadCount: 0 };
}

export async function markRead(userId: string, id: string) {
  if (!UUID.test(id)) throw notFound();
  const n = schema.notifications;
  const [updated] = await db
    .update(n)
    .set({ readAt: new Date() })
    .where(and(eq(n.id, id), visibleTo(userId), isNull(n.readAt)))
    .returning({ id: n.id });
  if (!updated) {
    // Already read (idempotent success) or not this user's: the second case must look exactly like "missing".
    const [owned] = await db.select({ id: n.id }).from(n).where(and(eq(n.id, id), visibleTo(userId))).limit(1);
    if (!owned) throw notFound();
  } else {
    notificationHub.publish(userId, { type: 'read', id });
  }
  const [unread] = await db.select({ value: count() }).from(n).where(and(visibleTo(userId), isNull(n.readAt)));
  return { id, unreadCount: Number(unread?.value ?? 0) };
}
