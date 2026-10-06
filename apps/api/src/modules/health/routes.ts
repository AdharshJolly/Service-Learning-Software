import type { Hono } from 'hono';
import { checkReadiness } from '../../health';
import type { Env } from '../../shared/env';

export function registerHealthRoutes(app: Hono<Env>) {
  // Liveness: the process is up and serving. Touches no dependency.
  app.get('/health', (c) => c.json({ status: 'ok' }));
  app.get('/health/live', (c) => c.json({ status: 'ok' }));
  // Readiness: dependencies required by the selected config. Public body is deliberately minimal;
  // per-check detail goes to the logs, never to unauthenticated clients.
  app.get('/health/ready', async (c) => {
    const checks = await checkReadiness();
    const ready = Object.values(checks).every((v) => v === 'ok');
    c.header('Cache-Control', 'no-store');
    return c.json({ status: ready ? 'ready' : 'unavailable' }, ready ? 200 : 503);
  });
}
