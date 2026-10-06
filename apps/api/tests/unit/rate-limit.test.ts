import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bucketStep } from '../../src/rate-limit/bucket';
import { InMemoryRateLimiter } from '../../src/rate-limit/memory';
import { parseReply } from '../../src/rate-limit/resp-client';
import { accountSubject, enforceRateLimit, FAIL_MODE, rateLimitKey, setRateLimiterForTests } from '../../src/rate-limit';
import { HttpError } from '../../src/errors';
import { setSecurityEventSinks, type SecurityEvent } from '../../src/observability/security-events';
import { RATE_LIMIT_POLICY_NAMES } from '../../src/config';

beforeAll(() => {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://u:p@localhost:5432/unit',
    FRONTEND_URL: 'https://app.service-learning.test',
    SESSION_SECRET: 'unit-test-session-secret-0123456789abcdef',
    STORAGE_PROVIDER: 'local',
    RATE_LIMIT_PROVIDER: 'memory',
  });
});

describe('bucketStep', () => {
  it('refills by elapsed * rate and caps at capacity', () => {
    const s = bucketStep({ tokens: 0, lastMs: 0 }, 2000, 10, 1, 1);
    expect(s.allowed).toBe(true);
    expect(s.tokens).toBeCloseTo(1, 6); // 2 tokens refilled, 1 spent
    expect(bucketStep({ tokens: 0, lastMs: 0 }, 1_000_000, 10, 1, 1).tokens).toBe(9);
  });
  it('computes Retry-After as ceil of the missing tokens / rate and never consumes on rejection', () => {
    const s = bucketStep({ tokens: 0.5, lastMs: 0 }, 0, 5, 0.25, 1);
    expect(s).toEqual({ allowed: false, tokens: 0.5, retryAfterSeconds: 2 });
  });
  it('ignores a clock that moves backwards', () => {
    expect(bucketStep({ tokens: 1, lastMs: 5000 }, 1000, 5, 1, 1).allowed).toBe(true);
  });
});

describe('InMemoryRateLimiter', () => {
  const p = { capacity: 3, refillRate: 1 };
  it('enforces capacity, refill, isolation and retry-after with an injected clock', async () => {
    let now = 0;
    const l = new InMemoryRateLimiter(() => now);
    for (let i = 0; i < 3; i++) expect((await l.consume({ key: 'a', policy: p })).allowed).toBe(true);
    const denied = await l.consume({ key: 'a', policy: p });
    expect(denied).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 1 });
    expect((await l.consume({ key: 'b', policy: p })).allowed).toBe(true);
    now = 1000;
    expect((await l.consume({ key: 'a', policy: p })).allowed).toBe(true);
    expect((await l.consume({ key: 'a', policy: p })).allowed).toBe(false);
  });
  it('reset makes a spent bucket full again and leaves other keys alone', async () => {
    const l = new InMemoryRateLimiter(() => 0);
    for (let i = 0; i < 3; i++) await l.consume({ key: 'r', policy: p });
    await l.consume({ key: 'other', policy: p });
    expect((await l.consume({ key: 'r', policy: p })).allowed).toBe(false);
    await l.reset('r');
    expect(await l.consume({ key: 'r', policy: p })).toEqual({ allowed: true, remaining: 2, retryAfterSeconds: 0 });
    expect((await l.consume({ key: 'other', policy: p })).remaining).toBe(1);
  });
  it('does not over-consume under concurrency', async () => {
    const l = new InMemoryRateLimiter(() => 0);
    const rs = await Promise.all(Array.from({ length: 100 }, () => l.consume({ key: 'c', policy: p })));
    expect(rs.filter((r) => r.allowed)).toHaveLength(3);
  });
});

describe('parseReply (RESP2)', () => {
  const b = (s: string) => Buffer.from(s, 'latin1');
  it('parses simple, integer, bulk, null and array replies', () => {
    expect(parseReply(b('+PONG\r\n'), 0)?.value).toBe('PONG');
    expect(parseReply(b(':42\r\n'), 0)?.value).toBe(42);
    expect(parseReply(b('$3\r\nabc\r\n'), 0)?.value).toBe('abc');
    expect(parseReply(b('$-1\r\n'), 0)?.value).toBeNull();
    expect(parseReply(b('*3\r\n:1\r\n:2\r\n$1\r\nx\r\n'), 0)?.value).toEqual([1, 2, 'x']);
  });
  it('returns an Error value for error replies and null for incomplete input', () => {
    expect(parseReply(b('-ERR boom\r\n'), 0)?.value).toBeInstanceOf(Error);
    expect(parseReply(b('$5\r\nab'), 0)).toBeNull();
    expect(parseReply(b('*2\r\n:1\r\n'), 0)).toBeNull();
  });
});

describe('key strategy and fail modes', () => {
  it('namespaces keys by policy and hashes account identifiers (no raw email in Redis)', () => {
    expect(rateLimitKey('upload', 'user:1')).toBe('rl:upload:user:1');
    expect(accountSubject('Student@Example.com ')).toBe(accountSubject('student@example.com'));
    expect(accountSubject('student@example.com')).not.toContain('student');
  });
  it('declares an explicit fail mode for every policy: closed for credential/upload/report, open otherwise', () => {
    expect(Object.keys(FAIL_MODE).sort()).toEqual([...RATE_LIMIT_POLICY_NAMES].sort());
    expect(FAIL_MODE).toMatchObject({ loginIp: 'closed', loginAccount: 'closed', upload: 'closed', report: 'closed', mutation: 'open', expensiveRead: 'open' });
  });
});

describe('enforceRateLimit', () => {
  const events: SecurityEvent[] = [];
  afterEach(() => {
    setRateLimiterForTests(undefined);
    setSecurityEventSinks(undefined);
    events.length = 0;
  });
  const setup = () => {
    const l = new InMemoryRateLimiter();
    setRateLimiterForTests(l);
    setSecurityEventSinks([{ emit: (e) => void events.push(e) }]);
    return l;
  };

  it('throws 429 with Retry-After and emits RATE_LIMITED, or LOGIN_RATE_LIMITED for login buckets', async () => {
    setup();
    // loginAccount default is 8/300: exhaust it.
    for (let i = 0; i < 8; i++) await enforceRateLimit('loginAccount', 'acct:x', { login: true });
    const err = (await enforceRateLimit('loginAccount', 'acct:x', { login: true, requestId: 'req-1', ip: '1.2.3.4' }).catch((e) => e)) as HttpError;
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(429);
    expect(err.code).toBe('RATE_LIMITED');
    expect(Number(err.headers?.['Retry-After'])).toBeGreaterThanOrEqual(1);
    expect(events).toEqual([expect.objectContaining({ type: 'LOGIN_RATE_LIMITED', requestId: 'req-1', ip: '1.2.3.4' })]);
    await enforceRateLimit('mutation', 'user:1').catch(() => {});
    expect(events.every((e) => e.type === 'LOGIN_RATE_LIMITED')).toBe(true);
  });

  it('fails closed (503) for upload/login/report and open for mutations when the backend is down', async () => {
    const l = setup();
    l.failing = true;
    for (const name of ['loginIp', 'loginAccount', 'upload', 'report'] as const) {
      const err = (await enforceRateLimit(name, 's').catch((e) => e)) as HttpError;
      expect(err).toBeInstanceOf(HttpError);
      expect(err.status).toBe(503);
      expect(err.code).toBe('RATE_LIMIT_UNAVAILABLE');
    }
    await expect(enforceRateLimit('mutation', 's')).resolves.toBeNull();
    await expect(enforceRateLimit('expensiveRead', 's')).resolves.toBeNull();
  });
});
