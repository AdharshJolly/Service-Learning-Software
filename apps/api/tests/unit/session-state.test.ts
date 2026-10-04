import { describe, it, expect } from 'vitest';
import { evaluateSession } from '../../src/security/session-state';

const now = new Date('2026-06-01T12:00:00Z');

describe('evaluateSession', () => {
  it('is valid before expiry and not revoked', () => {
    expect(evaluateSession({ expiresAt: new Date('2026-06-01T12:00:01Z'), revokedAt: null }, now)).toBe('VALID');
  });
  it('expires exactly at expires_at', () => {
    expect(evaluateSession({ expiresAt: now, revokedAt: null }, now)).toBe('EXPIRED');
    expect(evaluateSession({ expiresAt: new Date('2026-05-31T00:00:00Z'), revokedAt: null }, now)).toBe('EXPIRED');
  });
  it('is revoked once revoked_at is set, even if unexpired', () => {
    expect(evaluateSession({ expiresAt: new Date('2027-01-01T00:00:00Z'), revokedAt: new Date('2026-06-01T11:00:00Z') }, now)).toBe('REVOKED');
  });
});
