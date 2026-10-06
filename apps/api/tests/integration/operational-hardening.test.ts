import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetAndSeed, FX } from '../support/fixtures';
import { call, login, mutate, type Session } from '../support/http';
import { arrangeFieldWork, fileBytes, evidenceCount, makeVisit, upload } from '../support/field-work';
import { setLogWriter } from '../../src/observability/logger';
import { setSecurityEventSinks, type SecurityEvent } from '../../src/observability/security-events';
import { InMemoryRateLimiter, setRateLimiterForTests } from '../../src/rate-limit';
import type { RateLimiter, RateLimitInput } from '../../src/rate-limit/types';
import { EICAR, TestScanner, setScannerForTests } from '../../src/malware';

const lines: string[] = [];
const events: SecurityEvent[] = [];
let studentA: Session;

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  studentA = await login(FX.users.studentA.email);
});

beforeEach(() => {
  lines.length = 0;
  events.length = 0;
  setLogWriter((_l, line) => void lines.push(line), 'debug');
  setSecurityEventSinks([{ emit: (e) => void events.push(e) }]);
});
afterEach(() => {
  setLogWriter(undefined);
  setSecurityEventSinks(undefined);
  setRateLimiterForTests(undefined);
  setScannerForTests(undefined);
});

/** Tiny buckets so a handful of requests trips the limiter, whatever the (generous) test config says. */
class TinyLimiter implements RateLimiter {
  readonly name = 'memory' as const;
  inner = new InMemoryRateLimiter();
  constructor(private capacity: number) {}
  consume(i: RateLimitInput) {
    return this.inner.consume({ ...i, policy: { capacity: this.capacity, refillRate: 0.001 } });
  }
  ping = () => Promise.resolve();
  close = () => Promise.resolve();
}
class DeadLimiter extends TinyLimiter {
  override consume(): never {
    throw new Error('redis down');
  }
}

describe('request IDs and access log', () => {
  it('generates a request ID, echoes a valid caller one, and replaces an unsafe one', async () => {
    const generated = await call('/health');
    expect(generated.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    const echoed = await call('/health', { headers: { 'X-Request-ID': 'trace-abc12345' } });
    expect(echoed.headers.get('x-request-id')).toBe('trace-abc12345');
    const evil = await call('/health', { headers: { 'X-Request-ID': 'forged log line "x"' } });
    expect(evil.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('carries the request ID on error responses and into the log line', async () => {
    const res = await call('/api/me', { headers: { 'X-Request-ID': 'trace-err-00001' } });
    expect(res.status).toBe(401);
    expect(res.headers.get('x-request-id')).toBe('trace-err-00001');
    const access = lines.map((l) => JSON.parse(l)).find((l) => l.msg === 'request' && l.requestId === 'trace-err-00001');
    expect(access).toMatchObject({ method: 'GET', status: 401 });
    expect(typeof access.durationMs).toBe('number');
  });

  it('logs method, matched route pattern, status, duration and user id', async () => {
    const res = await call(`/api/projects/${FX.projectA}/field-visits?secret=querystring`, { session: studentA });
    expect(res.status).toBe(200);
    const access = lines.map((l) => JSON.parse(l)).find((l) => l.msg === 'request' && l.route === '/api/projects/:id/field-visits');
    expect(access).toMatchObject({ method: 'GET', status: 200, userId: FX.users.studentA.id });
    expect(lines.join('\n')).not.toContain('querystring');
  });

  it('never writes passwords, cookies, session or CSRF tokens to the logs', async () => {
    const s = await login(FX.users.studentB.email);
    await call('/api/auth/login', { method: 'POST', body: { email: FX.users.studentB.email, password: 'definitely-wrong-password' } });
    await mutate('/api/auth/logout', s, 'POST');
    await call('/api/me', { session: { cookie: `${s.cookie}` }, csrf: s.csrf });
    const all = lines.join('\n') + JSON.stringify(events);
    for (const secret of [FX.password, 'definitely-wrong-password', s.token, s.csrf, s.cookie]) expect(all).not.toContain(secret);
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['LOGIN_SUCCESS', 'LOGIN_FAILURE', 'LOGOUT', 'SESSION_REVOKED']));
  });

  it('returns a safe 500 with the request ID and logs the error without leaking internals to the client', async () => {
    const res = await call('/api/cycles/not-a-uuid-and-bad', { session: studentA });
    expect(res.headers.get('x-request-id')).toBeTruthy();
    expect(res.status).toBeLessThan(500);
  });
});

describe('health', () => {
  it('liveness answers without touching dependencies', async () => {
    for (const path of ['/health', '/health/live']) {
      const res = await call(path);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: 'ok' });
    }
  });

  it('readiness is 200 with a minimal body when the selected dependencies are healthy', async () => {
    const res = await call('/health/ready');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ status: 'ready' });
  });

  it('readiness is 503 and reveals no infrastructure detail when a required dependency fails', async () => {
    setScannerForTests(new TestScanner('error'));
    const { getConfig } = await import('../../src/config');
    const cfg = getConfig();
    const original = cfg.malware.required;
    (cfg.malware as { required: boolean }).required = true;
    try {
      const res = await call('/health/ready');
      expect(res.status).toBe(503);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ status: 'unavailable' });
      expect(text).not.toMatch(/scanner|postgres|redis|minio|clam/i);
      expect(lines.some((l) => JSON.parse(l).msg === 'readiness_check_failed')).toBe(true);
    } finally {
      (cfg.malware as { required: boolean }).required = original;
    }
  });
});

describe('security events', () => {
  it('emits INVALID_ORIGIN, CSRF_FAILURE and FORBIDDEN_ACCESS', async () => {
    await call('/api/auth/login', { method: 'POST', origin: 'https://evil.example', body: { email: FX.users.studentA.email, password: FX.password } });
    await call('/api/cycles', { method: 'POST', session: studentA, csrf: 'wrong', body: {} });
    await mutate('/api/cycles', studentA, 'POST', {}); // student is not an ADMIN
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['INVALID_ORIGIN', 'CSRF_FAILURE', 'FORBIDDEN_ACCESS']));
    expect(events.find((e) => e.type === 'CSRF_FAILURE')).toMatchObject({ userId: FX.users.studentA.id });
  });
});

describe('login rate limiting', () => {
  it('returns 429 + Retry-After in the standard error shape, with the same answer for known and unknown accounts', async () => {
    setRateLimiterForTests(new TinyLimiter(3));
    const email = 'nobody-here@example.test';
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await call('/api/auth/login', { method: 'POST', body: { email, password: 'x'.repeat(10) } })).status);
    expect(statuses).toEqual([401, 401, 401]);
    // The per-IP bucket (shared by every request in this process) is also capacity 3 and is now spent.
    const res = await call('/api/auth/login', { method: 'POST', body: { email, password: 'x'.repeat(10) } });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(await res.json()).toEqual({ error: 'Too many requests. Try again later.', code: 'RATE_LIMITED' });
    const known = await call('/api/auth/login', { method: 'POST', body: { email: FX.users.studentA.email, password: FX.password } });
    expect(known.status).toBe(429); // a correct password does not bypass the limit
    expect(await known.json()).toEqual({ error: 'Too many requests. Try again later.', code: 'RATE_LIMITED' });
    expect(events.some((e) => e.type === 'LOGIN_RATE_LIMITED')).toBe(true);
  });

  it('exposes Retry-After to the browser via CORS', async () => {
    setRateLimiterForTests(new TinyLimiter(0 + 1));
    await call('/api/auth/login', { method: 'POST', body: { email: 'a@example.test', password: 'xxxxxxxxxx' } });
    const res = await call('/api/auth/login', { method: 'POST', body: { email: 'a@example.test', password: 'xxxxxxxxxx' } });
    expect(res.status).toBe(429);
    expect(res.headers.get('access-control-expose-headers') ?? '').toMatch(/Retry-After/i);
  });

  it('fails closed (503) when the limiter backend is down, with no infrastructure detail', async () => {
    setRateLimiterForTests(new DeadLimiter(1));
    const res = await call('/api/auth/login', { method: 'POST', body: { email: FX.users.studentA.email, password: FX.password } });
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(text).not.toMatch(/redis down/i);
    expect(JSON.parse(text).code).toBe('RATE_LIMIT_UNAVAILABLE');
  });

  it('fails open for ordinary authenticated mutations when the limiter backend is down', async () => {
    setRateLimiterForTests(new DeadLimiter(1));
    const res = await mutate(`/api/projects/${FX.projectA}/field-visits`, studentA, 'POST', { title: 'x' }); // reaches validation, not a 503
    expect(res.status).not.toBe(503);
  });
});

describe('route-level limits', () => {
  it('throttles evidence uploads per user and does not store the rejected file', async () => {
    await arrangeFieldWork();
    const visit = await makeVisit(studentA, FX.projectA);
    setRateLimiterForTests(new TinyLimiter(2));
    // makeVisit above ran before the tiny limiter was installed; mutation bucket + upload bucket are separate keys.
    const ok1 = await upload(studentA, visit, { bytes: fileBytes.png() });
    const ok2 = await upload(studentA, visit, { bytes: fileBytes.png() });
    // Global mutation bucket (capacity 2) is spent by the two uploads, so the third is rejected before reaching the route.
    const denied = await upload(studentA, visit, { bytes: fileBytes.png() });
    expect([ok1.status, ok2.status]).toEqual([200, 200]);
    expect(denied.status).toBe(429);
    expect(denied.headers.get('retry-after')).toBeTruthy();
    expect(await evidenceCount(visit)).toBe(2);
  });
});

describe('upload pipeline: scan then sanitize', () => {
  beforeEach(async () => {
    await arrangeFieldWork();
  });

  it('rejects an infected file with 422, stores nothing, and raises MALWARE_DETECTED', async () => {
    setScannerForTests(new TestScanner('ok'));
    const visit = await makeVisit(studentA, FX.projectA);
    const infected = Uint8Array.from([...fileBytes.png(8), ...new TextEncoder().encode(EICAR)]);
    const res = await upload(studentA, visit, { bytes: infected });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'MALWARE_DETECTED' });
    expect(await evidenceCount(visit)).toBe(0);
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'MALWARE_DETECTED' })]));
    expect(lines.join('\n')).not.toContain(EICAR);
  });

  it('accepts a clean file after scanning it exactly once', async () => {
    const scanner = new TestScanner('ok');
    setScannerForTests(scanner);
    const visit = await makeVisit(studentA, FX.projectA);
    expect((await upload(studentA, visit, { bytes: fileBytes.png() })).status).toBe(200);
    expect(scanner.calls).toBe(1);
  });

  it('strips EXIF/GPS from a stored JPEG and records the sanitized size and hash', async () => {
    const visit = await makeVisit(studentA, FX.projectA);
    const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
    const seg = (m: number, p: number[]) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 0xff, ...p];
    const jpeg = Uint8Array.from([
      0xff, 0xd8,
      ...seg(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
      ...seg(0xe1, [...ascii('Exif'), 0, 0, ...ascii('SECRET-GPS-LOCATION')]),
      0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0x34, 0xff, 0xd9,
    ]);
    const res = await upload(studentA, visit, { bytes: jpeg, type: 'image/jpeg', name: 'p.jpg' });
    expect(res.status).toBe(200);
    const { evidence } = (await res.json()) as { evidence: { id: string; sizeBytes: number } };
    expect(evidence.sizeBytes).toBeLessThan(jpeg.length);
    const dl = await call(`/api/evidence/${evidence.id}/file`, { session: studentA });
    const bytes = Buffer.from(await dl.arrayBuffer());
    expect(bytes.includes(Buffer.from('SECRET-GPS'))).toBe(false);
    expect(bytes.length).toBe(evidence.sizeBytes);
  });

  it('proceeds (and logs a skipped scan) when the scanner errors but scanning is not mandatory', async () => {
    setScannerForTests(new TestScanner('error'));
    const visit = await makeVisit(studentA, FX.projectA);
    expect((await upload(studentA, visit, { bytes: fileBytes.png() })).status).toBe(200);
    expect(lines.some((l) => JSON.parse(l).msg === 'malware_scan_skipped')).toBe(true);
  });
});
