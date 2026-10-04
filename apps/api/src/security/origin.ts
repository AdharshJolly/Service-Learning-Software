export const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export type OriginDecision = { ok: true } | { ok: false; reason: 'ORIGIN_NOT_ALLOWED' | 'ORIGIN_MISSING' };

/**
 * Origin policy:
 *  - an Origin header, when present, must be on the allowlist (any method);
 *  - state-changing methods must carry an Origin header (browsers always send one for these).
 */
export function checkOrigin(method: string, origin: string | undefined, allowedOrigins: readonly string[]): OriginDecision {
  if (origin === undefined || origin === '') {
    return MUTATING_METHODS.has(method.toUpperCase()) ? { ok: false, reason: 'ORIGIN_MISSING' } : { ok: true };
  }
  return allowedOrigins.includes(origin) ? { ok: true } : { ok: false, reason: 'ORIGIN_NOT_ALLOWED' };
}
