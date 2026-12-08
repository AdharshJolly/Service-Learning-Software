import { describe, it, expect } from 'vitest';
import { checkOrigin } from '../../src/security/origin';

const allowed = ['https://app.example.org'];

describe('checkOrigin', () => {
  it('accepts an allowlisted origin for any method', () => {
    expect(checkOrigin('POST', 'https://app.example.org', allowed)).toEqual({ ok: true });
    expect(checkOrigin('GET', 'https://app.example.org', allowed)).toEqual({ ok: true });
  });
  it('rejects non-allowlisted origins, including look-alikes and "null"', () => {
    for (const o of ['https://evil.test', 'http://app.example.org', 'https://app.example.org.evil.test', 'https://app.example.org:8443', 'null', '*']) {
      expect(checkOrigin('POST', o, allowed)).toEqual({ ok: false, reason: 'ORIGIN_NOT_ALLOWED' });
      expect(checkOrigin('GET', o, allowed)).toEqual({ ok: false, reason: 'ORIGIN_NOT_ALLOWED' });
    }
  });
  it('requires an Origin on state-changing requests only', () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'patch']) {
      expect(checkOrigin(m, undefined, allowed)).toEqual({ ok: false, reason: 'ORIGIN_MISSING' });
    }
    expect(checkOrigin('GET', undefined, allowed)).toEqual({ ok: true });
  });
});
