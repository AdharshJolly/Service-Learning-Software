import { compareCodePoint } from '../domain/compare';

/** Key-sorted JSON, so a hash of a snapshot does not depend on key order (PostgreSQL jsonb does not preserve it). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    const body = Object.keys(o).sort(compareCodePoint).filter((k) => o[k] !== undefined).map((k) => [JSON.stringify(k), canonicalJson(o[k])].join(':')).join(',');
    return `{${body}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
