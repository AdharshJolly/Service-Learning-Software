/**
 * Code-point ordering, identical to the default `Array.prototype.sort()` order. Canonical JSON and AWS request
 * signing depend on this exact order, so it must not become locale-aware.
 */
export function compareCodePoint(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
