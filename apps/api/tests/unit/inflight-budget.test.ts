import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { inflightByteBudget } from '../../src/rate-limit/inflight';
import { isUndeclaredMimeType } from '@service-learning/validation';

describe('inflightByteBudget', () => {
  const setup = () => {
    const budget = inflightByteBudget({ budgetBytes: 100, maxRequestBytes: 40, retryAfterSeconds: 7 });
    let release: () => void = () => {};
    const app = new Hono();
    app.post('/hold', budget as never, async (c) => {
      await new Promise<void>((r) => { release = r; });
      return c.text('ok');
    });
    app.post('/quick', budget as never, (c) => c.text('ok'));
    const post = (path: string, length?: number) =>
      app.request(path, { method: 'POST', headers: length === undefined ? {} : { 'content-length': String(length) } });
    return { budget, post, release: () => release() };
  };

  it('refuses with 503 + Retry-After while the budget is taken, and frees it when the request ends', async () => {
    const { budget, post, release } = setup();
    const held = post('/hold'); // no Content-Length: reserves the max body (40) x 2 copies = 80
    await new Promise((r) => setTimeout(r, 0));
    expect(budget.inUse()).toBe(80);
    const refused = await post('/quick', 20); // 80 + 40 > 100
    expect(refused.status).toBe(503);
    expect(refused.headers.get('retry-after')).toBe('7');
    expect(((await refused.json()) as { code: string }).code).toBe('UPLOADS_BUSY');
    expect((await post('/quick', 10)).status).toBe(200); // 80 + 20 fits
    release();
    expect((await held).status).toBe(200);
    expect(budget.inUse()).toBe(0);
  });

  it('caps the bytes one user holds (first upload always admitted), without blocking other users', async () => {
    // Each request reserves 10 x 2 = 20; a user may hold 30, so a second concurrent upload is refused.
    const budget = inflightByteBudget({ budgetBytes: 1000, maxRequestBytes: 40, perUserBytes: 30 });
    let release: () => void = () => {};
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('user' as never, { id: c.req.header('x-user') } as never); await next(); });
    app.post('/hold', budget as never, async (c) => { await new Promise<void>((r) => { release = r; }); return c.text('ok'); });
    app.post('/quick', budget as never, (c) => c.text('ok'));
    const post = (path: string, user: string) => app.request(path, { method: 'POST', headers: { 'content-length': '10', 'x-user': user } });
    const held = post('/hold', 'a');
    await new Promise((r) => setTimeout(r, 0));
    const second = await post('/quick', 'a');
    expect(second.status).toBe(429);
    expect(((await second.json()) as { code: string }).code).toBe('UPLOAD_IN_PROGRESS');
    expect((await post('/quick', 'b')).status).toBe(200);
    release();
    expect((await held).status).toBe(200);
    expect((await post('/quick', 'a')).status).toBe(200);
    expect(budget.inUse()).toBe(0);
  });

  it('caps one reservation at the budget so a single upload always fits', async () => {
    const budget = inflightByteBudget({ budgetBytes: 50, maxRequestBytes: 40 });
    const app = new Hono();
    app.post('/', budget as never, (c) => c.text('ok'));
    expect((await app.request('/', { method: 'POST', headers: { 'content-length': '40' } })).status).toBe(200);
    expect(budget.inUse()).toBe(0);
  });
});

describe('isUndeclaredMimeType', () => {
  it('treats missing, empty and octet-stream as undeclared, real types as declared', () => {
    expect(isUndeclaredMimeType(undefined)).toBe(true);
    expect(isUndeclaredMimeType('')).toBe(true);
    expect(isUndeclaredMimeType('application/octet-stream')).toBe(true);
    expect(isUndeclaredMimeType('application/pdf')).toBe(false);
  });
});
