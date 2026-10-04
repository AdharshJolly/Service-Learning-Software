import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSafeStorageKey, LocalDiskStorage, newReportStorageKey, newStorageKey } from '../../src/storage';

let root: string;
let storage: LocalDiskStorage;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'sl-artifact-unit-')); storage = new LocalDiskStorage(root); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const bytes = (s: string) => new TextEncoder().encode(s);

describe('artifact storage (shared by evidence and reports)', () => {
  it('put / get / exists / delete round-trip, and delete is idempotent', async () => {
    const key = newReportStorageKey();
    expect(await storage.exists(key)).toBe(false);
    expect(await storage.get(key)).toBeNull();
    await storage.put(key, bytes('hello'));
    expect(await storage.exists(key)).toBe(true);
    expect(new TextDecoder().decode((await storage.get(key))!)).toBe('hello');
    await storage.delete(key);
    await storage.delete(key);
    expect(await storage.exists(key)).toBe(false);
  });

  it('never overwrites an existing object', async () => {
    const key = newReportStorageKey();
    await storage.put(key, bytes('first'));
    await expect(storage.put(key, bytes('second'))).rejects.toThrow();
    expect(new TextDecoder().decode((await storage.get(key))!)).toBe('first');
  });

  it('server-generated keys are in their own namespace and pass the key check', () => {
    expect(newReportStorageKey()).toMatch(/^reports\/[0-9a-f-]{36}$/);
    expect(newStorageKey()).toMatch(/^evidence\/[0-9a-f-]{36}$/);
    expect(isSafeStorageKey(newReportStorageKey())).toBe(true);
    expect(isSafeStorageKey(newStorageKey())).toBe(true);
  });

  const UUID = '123e4567-e89b-42d3-a456-426614174000';
  const unsafe = [
    '', 'reports', 'reports/', `reports/${UUID}/`, `reports/${UUID}.pdf`, `reports/../${UUID}`, `../reports/${UUID}`, `reports/${UUID}/../../x`,
    `/reports/${UUID}`, `reports\\${UUID}`, `C:\\temp\\${UUID}`, `other/${UUID}`, `reports/${UUID.toUpperCase()}`, `reports/${UUID}\n`, `reports/${UUID}\0`, `evidence/../reports/${UUID}`,
    'reports/not-a-uuid', `reports//${UUID}`, `reports/%2e%2e%2f${UUID}`,
  ];
  it.each(unsafe)('rejects client-style / traversal key %j on every operation', async (key) => {
    expect(isSafeStorageKey(key)).toBe(false);
    await expect(storage.put(key, bytes('x'))).rejects.toThrow('Unsafe storage key');
    await expect(storage.get(key)).rejects.toThrow('Unsafe storage key');
    await expect(storage.exists(key)).rejects.toThrow('Unsafe storage key');
    await expect(storage.delete(key)).rejects.toThrow('Unsafe storage key');
    expect(await readdir(root)).toEqual([]); // nothing was created, inside or outside the root
  });
});
