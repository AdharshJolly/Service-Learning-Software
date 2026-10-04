import { describe, it, expect } from 'vitest';
import { generateSessionToken, hashSessionToken, deriveCsrfToken, verifyCsrfToken } from '../../src/security/tokens';

const SECRET = 'unit-test-secret-0123456789abcdef0123456789';

describe('session tokens', () => {
  it('generates 256-bit URL-safe tokens that never repeat', () => {
    const tokens = new Set(Array.from({ length: 500 }, () => generateSessionToken()));
    expect(tokens.size).toBe(500);
    for (const t of tokens) {
      expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes, base64url, no padding
    }
  });

  it('hashes with SHA-256 (hex, 64 chars), deterministically, without revealing the token', () => {
    const token = generateSessionToken();
    const hash = hashSessionToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashSessionToken(token));
    expect(hash).not.toContain(token);
    expect(hashSessionToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('csrf tokens', () => {
  it('is bound to one session and one server secret', () => {
    const a = generateSessionToken();
    const b = generateSessionToken();
    const csrfA = deriveCsrfToken(a, SECRET);
    expect(csrfA).toBe(deriveCsrfToken(a, SECRET));
    expect(csrfA).not.toBe(deriveCsrfToken(b, SECRET));
    expect(csrfA).not.toBe(deriveCsrfToken(a, SECRET + 'x'));
    expect(csrfA).not.toBe(a);
    expect(csrfA).not.toBe(hashSessionToken(a));
  });

  it('verifies only the matching token', () => {
    const a = generateSessionToken();
    const b = generateSessionToken();
    const csrfA = deriveCsrfToken(a, SECRET);
    expect(verifyCsrfToken(csrfA, a, SECRET)).toBe(true);
    expect(verifyCsrfToken(undefined, a, SECRET)).toBe(false);
    expect(verifyCsrfToken('', a, SECRET)).toBe(false);
    expect(verifyCsrfToken('garbage', a, SECRET)).toBe(false);
    expect(verifyCsrfToken(csrfA, b, SECRET)).toBe(false);
    expect(verifyCsrfToken(csrfA.slice(0, -1), a, SECRET)).toBe(false);
  });
});
