import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { RedisTokenBucketRateLimiter } from '../../src/rate-limit/redis';
import { RespClient } from '../../src/rate-limit/resp-client';
import type { RateLimitPolicy } from '../../src/rate-limit/types';
import { TEST_REDIS_URL } from '../support/infra-env';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const key = (label: string) => `rl:test:${randomUUID()}:${label}`;
const policy = (capacity: number, perSecond: number): RateLimitPolicy => ({ capacity, refillRate: perSecond });

let a: RedisTokenBucketRateLimiter;
let b: RedisTokenBucketRateLimiter; // second "API instance" sharing the same Redis
let raw: RespClient;

beforeAll(() => {
  a = new RedisTokenBucketRateLimiter(TEST_REDIS_URL);
  b = new RedisTokenBucketRateLimiter(TEST_REDIS_URL);
  raw = new RespClient({ url: TEST_REDIS_URL });
});
afterAll(async () => {
  await Promise.all([a.close(), b.close(), raw.close()]);
});

describe('RedisTokenBucketRateLimiter (real Redis)', () => {
  it('answers ping', async () => {
    await expect(a.ping()).resolves.toBeUndefined();
  });

  it('starts full, consumes one token per request and reports remaining', async () => {
    const k = key('basic');
    const r1 = await a.consume({ key: k, policy: policy(3, 0.001) });
    expect(r1).toEqual({ allowed: true, remaining: 2, retryAfterSeconds: 0 });
    const r2 = await a.consume({ key: k, policy: policy(3, 0.001) });
    expect(r2.remaining).toBe(1);
  });

  it('reset makes a spent bucket full again', async () => {
    const k = key('reset');
    for (let i = 0; i < 2; i++) await a.consume({ key: k, policy: policy(2, 0.001) });
    expect((await a.consume({ key: k, policy: policy(2, 0.001) })).allowed).toBe(false);
    await b.reset(k);
    expect(await a.consume({ key: k, policy: policy(2, 0.001) })).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 0 });
  });

  it('rejects once the capacity is spent and returns a Retry-After of at least 1 second', async () => {
    const k = key('capacity');
    for (let i = 0; i < 3; i++) expect((await a.consume({ key: k, policy: policy(3, 0.5) })).allowed).toBe(true);
    const denied = await a.consume({ key: k, policy: policy(3, 0.5) });
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(denied.retryAfterSeconds).toBeLessThanOrEqual(2); // 1 token at 0.5/s = 2s
  });

  it('does not consume tokens for rejected requests', async () => {
    const k = key('no-consume-on-reject');
    const p = policy(2, 0.001);
    await a.consume({ key: k, policy: p });
    await a.consume({ key: k, policy: p });
    for (let i = 0; i < 25; i++) expect((await a.consume({ key: k, policy: p })).allowed).toBe(false);
    // With an expensive refill rate of 1/s a bucket that had been drained by rejections would still be empty after 1.2s:
    const fast = policy(2, 1);
    const k2 = key('no-consume-on-reject-2');
    await a.consume({ key: k2, policy: fast });
    await a.consume({ key: k2, policy: fast });
    for (let i = 0; i < 10; i++) await a.consume({ key: k2, policy: fast });
    await sleep(1200);
    expect((await a.consume({ key: k2, policy: fast })).allowed).toBe(true);
  });

  it('refills over time based on elapsed Redis time, capped at capacity', async () => {
    const k = key('refill');
    const p = policy(4, 4); // 4 tokens/s
    for (let i = 0; i < 4; i++) await a.consume({ key: k, policy: p });
    expect((await a.consume({ key: k, policy: p })).allowed).toBe(false);
    await sleep(600); // ~2.4 tokens
    const r = await a.consume({ key: k, policy: p });
    expect(r.allowed).toBe(true);
    await sleep(2000); // would be 8 tokens uncapped; capacity is 4
    const full = await a.consume({ key: k, policy: p });
    expect(full.remaining).toBeLessThanOrEqual(3);
    expect(full.remaining).toBeGreaterThanOrEqual(3);
  });

  it('never over-consumes under heavy concurrency (single instance)', async () => {
    const k = key('concurrent');
    const results = await Promise.all(Array.from({ length: 200 }, () => a.consume({ key: k, policy: policy(10, 0.0001) })));
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect(results.filter((r) => !r.allowed)).toHaveLength(190);
  });

  it('shares state across instances: two limiters hitting one bucket never exceed capacity together', async () => {
    const k = key('multi-instance');
    const p = policy(20, 0.0001);
    const results = await Promise.all(Array.from({ length: 150 }, (_, i) => (i % 2 ? a : b).consume({ key: k, policy: p })));
    expect(results.filter((r) => r.allowed)).toHaveLength(20);
  });

  it('isolates keys and policies from each other', async () => {
    const k1 = key('iso-1');
    const k2 = key('iso-2');
    const p = policy(1, 0.0001);
    expect((await a.consume({ key: k1, policy: p })).allowed).toBe(true);
    expect((await a.consume({ key: k1, policy: p })).allowed).toBe(false);
    expect((await a.consume({ key: k2, policy: p })).allowed).toBe(true);
  });

  it('supports a cost greater than one and rejects a cost larger than capacity', async () => {
    const k = key('cost');
    const p = policy(5, 0.001);
    expect((await a.consume({ key: k, policy: p, cost: 3 })).remaining).toBe(2);
    expect((await a.consume({ key: k, policy: p, cost: 3 })).allowed).toBe(false);
    expect((await a.consume({ key: key('cost-too-big'), policy: p, cost: 6 })).allowed).toBe(false);
  });

  it('sets a TTL on the bucket so inactive keys expire', async () => {
    const k = key('ttl');
    await a.consume({ key: k, policy: policy(2, 2) }); // refill period 1s, +1s grace
    const ttl = (await raw.command('PTTL', k)) as number;
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(2000);
    await sleep(2300);
    expect(await raw.command('EXISTS', k)).toBe(0);
    // A new request after expiry starts from a full bucket again.
    expect((await a.consume({ key: k, policy: policy(2, 2) })).remaining).toBe(1);
  });

  it('recovers from a flushed script cache (NOSCRIPT)', async () => {
    const k = key('noscript');
    await a.consume({ key: k, policy: policy(5, 1) });
    await raw.command('SCRIPT', 'FLUSH');
    await expect(a.consume({ key: k, policy: policy(5, 1) })).resolves.toMatchObject({ allowed: true });
  });
});

describe('Redis failure', () => {
  it('throws (never answers allowed) when Redis is unreachable', async () => {
    const dead = new RedisTokenBucketRateLimiter('redis://127.0.0.1:1/0', { connectTimeoutMs: 300 });
    await expect(dead.consume({ key: key('dead'), policy: policy(5, 1) })).rejects.toThrow(/Redis/);
    await expect(dead.ping()).rejects.toThrow();
    await dead.close();
  });

  it('times out on a server that accepts connections but never answers', async () => {
    const net = await import('node:net');
    const sockets: import('node:net').Socket[] = [];
    const server = net.createServer((s) => { sockets.push(s); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const stuck = new RedisTokenBucketRateLimiter(`redis://127.0.0.1:${port}/0`, { commandTimeoutMs: 200 });
    await expect(stuck.consume({ key: key('stuck'), policy: policy(5, 1) })).rejects.toThrow(/timed out/);
    await stuck.close();
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => server.close(r));
  });

  it('does not echo the connection string (and its password) in errors', async () => {
    const dead = new RedisTokenBucketRateLimiter('redis://user:hunter2secret@127.0.0.1:1/0', { connectTimeoutMs: 300 });
    const err = await dead.consume({ key: key('leak'), policy: policy(5, 1) }).catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain('hunter2secret');
    await dead.close();
  });
});
