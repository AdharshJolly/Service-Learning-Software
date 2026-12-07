import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, utimes, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalDiskStorage, newReportStorageKey, newStorageKey } from '../../src/storage';
import { StorageError } from '../../src/storage/errors';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sl-local-storage-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const v of it) out.push(v);
  return out;
}

describe('LocalDiskStorage', () => {
  it('stores bytes and reports their size', async () => {
    const storage = new LocalDiskStorage(root, 'evidence');
    const key = newStorageKey();
    expect(await storage.stat(key)).toBeNull();
    await storage.put(key, bytes('hello world'));
    expect(await storage.stat(key)).toEqual({ sizeBytes: 11 });
    expect(text(await storage.get(key))).toBe('hello world');
  });

  it('accepts a matching expected hash (any case) and rejects a mismatch without leaving anything', async () => {
    const storage = new LocalDiskStorage(root, 'reports');
    const ok = newReportStorageKey();
    await storage.put(ok, bytes('abc'), { expectedSha256: sha('abc').toUpperCase() });
    expect(await storage.exists(ok)).toBe(true);

    const bad = newReportStorageKey();
    await expect(storage.put(bad, bytes('abc'), { expectedSha256: sha('other') })).rejects.toMatchObject({ code: 'INTEGRITY' });
    expect(await storage.exists(bad)).toBe(false);
  });

  it('refuses to overwrite and leaves no temp file behind', async () => {
    const storage = new LocalDiskStorage(root, 'evidence');
    const key = newStorageKey();
    await storage.put(key, bytes('first'));
    await expect(storage.put(key, bytes('second'))).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    expect(text(await storage.get(key))).toBe('first');
    expect((await readdir(join(root, 'evidence'))).filter((n) => n.includes('.tmp-'))).toEqual([]);
  });

  it('rejects keys from the wrong namespace and unsafe keys', async () => {
    const storage = new LocalDiskStorage(root, 'evidence');
    await expect(storage.put(newReportStorageKey(), bytes('x'))).rejects.toBeInstanceOf(StorageError);
    await expect(storage.get('../../etc/passwd')).rejects.toBeInstanceOf(StorageError);
    await expect(storage.exists('evidence/not-a-uuid')).rejects.toBeInstanceOf(StorageError);
  });

  it('returns null for a key that is a directory rather than a file', async () => {
    const storage = new LocalDiskStorage(root, 'evidence');
    const key = newStorageKey();
    await mkdir(join(root, key), { recursive: true });
    expect(await storage.get(key)).toBeNull();
    expect(await storage.exists(key)).toBe(false);
    expect(await storage.stat(key)).toBeNull();
  });

  it('ping succeeds on a writable root and creates it when missing', async () => {
    const storage = new LocalDiskStorage(join(root, 'nested', 'root'), 'evidence');
    await expect(storage.ping()).resolves.toBeUndefined();
  });

  it('ping reports UNAVAILABLE when the root cannot be created', async () => {
    const blocker = join(root, 'file');
    await writeFile(blocker, 'x');
    const storage = new LocalDiskStorage(join(blocker, 'child'), 'evidence');
    await expect(storage.ping()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('put reports UNAVAILABLE when the directory cannot be created', async () => {
    const blocker = join(root, 'evidence');
    await writeFile(blocker, 'x');
    const storage = new LocalDiskStorage(root, 'evidence');
    await expect(storage.put(newStorageKey(), bytes('x'))).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('lists only real keys of its namespace and skips temp files and foreign names', async () => {
    const storage = new LocalDiskStorage(root, 'evidence');
    expect(await collect(storage.list())).toEqual([]); // directory does not exist yet
    const a = newStorageKey();
    const b = newStorageKey();
    await storage.put(a, bytes('a'));
    await storage.put(b, bytes('b'));
    await writeFile(join(root, 'evidence', 'stray.txt'), 'x');
    await writeFile(join(root, 'evidence', `${a.split('/')[1]}.tmp-abc123`), 'x');
    expect((await collect(storage.list())).sort()).toEqual([a, b].sort());
  });

  it('an unscoped store lists both namespaces', async () => {
    const storage = new LocalDiskStorage(root);
    const e = newStorageKey();
    const r = newReportStorageKey();
    await storage.put(e, bytes('e'));
    await storage.put(r, bytes('r'));
    expect((await collect(storage.list())).sort()).toEqual([e, r].sort());
  });

  it('listWithAge returns the modification time of each object', async () => {
    const storage = new LocalDiskStorage(root, 'evidence');
    const key = newStorageKey();
    await storage.put(key, bytes('x'));
    const old = new Date('2024-01-02T03:04:05Z');
    await utimes(join(root, key), old, old);
    const rows = await collect(storage.listWithAge());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.key).toBe(key);
    expect(rows[0]!.lastModified.getTime()).toBe(old.getTime());
  });

  it('purgeStaleTemp removes only old temp files and never real keys', async () => {
    const storage = new LocalDiskStorage(root, 'evidence');
    const key = newStorageKey();
    await storage.put(key, bytes('keep'));
    const dir = join(root, 'evidence');
    const oldTmp = join(dir, 'abc.tmp-old');
    const freshTmp = join(dir, 'abc.tmp-fresh');
    await writeFile(oldTmp, 'x');
    await writeFile(freshTmp, 'x');
    const longAgo = new Date(Date.now() - 3 * 60 * 60 * 1000);
    await utimes(oldTmp, longAgo, longAgo);

    expect(await storage.purgeStaleTemp()).toBe(1);
    const left = await readdir(dir);
    expect(left).toContain('abc.tmp-fresh');
    expect(left).not.toContain('abc.tmp-old');
    expect(text(await storage.get(key))).toBe('keep');
    expect(await storage.purgeStaleTemp(0)).toBe(1); // the fresh one is stale at threshold 0
  });

  it('purgeStaleTemp on a namespace with no directory removes nothing', async () => {
    expect(await new LocalDiskStorage(root, 'reports').purgeStaleTemp()).toBe(0);
  });
});
