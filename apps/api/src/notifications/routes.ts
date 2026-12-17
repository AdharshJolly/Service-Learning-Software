import type { Hono, MiddlewareHandler } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { notificationBulkSchema, notificationListQuerySchema } from '@service-learning/validation';
import type { Env } from '../shared/env';
import type { ValidationHook } from '../shared/validation-hook';
import { bulkNotifications, listNotifications, getUnreadCount, markAllRead, markRead } from './inbox';

/**
 * Notification REST API (Milestone K; docs/notifications.md). Transport only: every operation is scoped to the session's
 * user id, and the queries, cursor and read-state publishing live in ./inbox (Milestone L9).
 */
type Deps = {
  authMiddleware: MiddlewareHandler<Env>;
  roleMiddleware: (roles: string[]) => MiddlewareHandler<Env>;
  validationHook: ValidationHook;
};

// The cursor helpers moved to ./inbox with the query they belong to; re-exported so existing importers keep working.
export { encodeCursor, decodeCursor } from './inbox';

export function registerNotificationRoutes(app: Hono<Env>, { authMiddleware, validationHook }: Deps) {
  app
    .get('/api/notifications', authMiddleware, zValidator('query', notificationListQuerySchema, validationHook), async (c) => {
      return c.json(await listNotifications(c.get('user').id, c.req.valid('query')));
    })

    .get('/api/notifications/unread-count', authMiddleware, async (c) => {
      return c.json(await getUnreadCount(c.get('user').id));
    })

    .post('/api/notifications/bulk', authMiddleware, zValidator('json', notificationBulkSchema, validationHook), async (c) => {
      const { action, ids } = c.req.valid('json');
      return c.json(await bulkNotifications(c.get('user').id, action, ids));
    })

    .post('/api/notifications/read-all', authMiddleware, async (c) => {
      return c.json(await markAllRead(c.get('user').id));
    })

    .post('/api/notifications/:id/read', authMiddleware, async (c) => {
      return c.json(await markRead(c.get('user').id, c.req.param('id')));
    });
}
