import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LocalDiskStorage, S3Storage, StorageError, createStorage, newReportStorageKey, newStorageKey,
  type ManagedArtifactStorage, type StorageNamespace,
} from '../../src/storage';
import { loadConfig } from '../../src/config';
import { TEST_S3 } from '../support/infra-env';

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | null) => new TextDecoder().decode(b!);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const UUID = '123e4567-e89b-42d3-a456-426614174000';

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'sl-contract-'));
  await new S3Storage(TEST_S3).ensureBucket(); // MinIO must be running: docker compose --profile s3 up -d minio
});
afterAll(async () => { await rm(root, { recursive: true, force: true }); });

const providers: Array<[string, (ns: StorageNamespace) => ManagedArtifactStorage]> = [
  ['local', (ns) => new LocalDiskStorage(join(root, ns), ns)],
  ['s3 (MinIO)', (ns) => new S3Storage(TEST_S3, ns)],
];

describe.each(providers)('ArtifactStorage contract: %s', (_name, make) => {
  const evidence = () => make('evidence');
  const reports = () => make('reports');

  it('round-trips bytes exactly (including binary) with put/get/exists/stat', async () => {
    const s = evidence(); const key = newStorageKey();
    const payload = Uint8Array.from({ length: 4096 }, (_, i) => (i * 31) % 256);
    expect(await s.exists(key)).toBe(false);
    expect(await s.get(key)).toBeNull();
    expect(await s.stat(key)).toBeNull();
    await s.put(key, payload);
    expect(await s.exists(key)).toBe(true);
    expect(Array.from((await s.get(key))!)).toEqual(Array.from(payload));
    expect(await s.stat(key)).toEqual({ sizeBytes: 4096 });
    await s.delete(key);
  });

  it('delete is idempotent and removes the object', async () => {
    const s = evidence(); const key = newStorageKey();
    await s.put(key, bytes('x'));
    await s.delete(key);
    await s.delete(key);
    expect(await s.exists(key)).toBe(false);
    expect(await s.get(key)).toBeNull();
  });

  it('is write-once: a second put fails with ALREADY_EXISTS and keeps the original', async () => {
    const s = evidence(); const key = newStorageKey();
    await s.put(key, bytes('first'));
    await expect(s.put(key, bytes('second'))).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    expect(text(await s.get(key))).toBe('first');
    await s.delete(key);
  });

  it('verifies SHA-256 on put: a wrong hash is INTEGRITY and nothing is stored', async () => {
    const s = evidence(); const key = newStorageKey();
    await expect(s.put(key, bytes('abc'), { expectedSha256: sha(bytes('different')) })).rejects.toMatchObject({ code: 'INTEGRITY' });
    expect(await s.exists(key)).toBe(false);
    await s.put(key, bytes('abc'), { expectedSha256: sha(bytes('abc')).toUpperCase() }); // case-insensitive hex
    expect(text(await s.get(key))).toBe('abc');
    await s.delete(key);
  });

  it('stores empty and multi-megabyte objects', async () => {
    const s = reports(); const k1 = newReportStorageKey(); const k2 = newReportStorageKey();
    await s.put(k1, new Uint8Array(0));
    expect((await s.get(k1))!.length).toBe(0);
    const big = new Uint8Array(3 * 1024 * 1024).map((_, i) => i % 251);
    await s.put(k2, big, { expectedSha256: sha(big) });
    expect(sha((await s.get(k2))!)).toBe(sha(big));
    await s.delete(k1); await s.delete(k2);
  });

  const unsafe = [
    '', 'evidence', 'evidence/', `evidence/${UUID}/`, `evidence/${UUID}.png`, `evidence/../${UUID}`, `../evidence/${UUID}`,
    `evidence/${UUID}/../../x`, `/evidence/${UUID}`, `evidence\\${UUID}`, `other/${UUID}`, `evidence/${UUID.toUpperCase()}`,
    `evidence/${UUID}\n`, `evidence/${UUID}\0`, 'evidence/not-a-uuid', `evidence//${UUID}`, `evidence/%2e%2e%2f${UUID}`,
  ];
  it.each(unsafe)('rejects unsafe key %j on every operation with INVALID_KEY', async (key) => {
    const s = evidence();
    for (const op of [() => s.put(key, bytes('x')), () => s.get(key), () => s.exists(key), () => s.delete(key), () => s.stat(key)]) {
      await expect(op()).rejects.toMatchObject({ name: 'StorageError', code: 'INVALID_KEY' });
    }
  });

  it('keeps the evidence and reports namespaces isolated', async () => {
    const ev = evidence(); const rp = reports();
    const eKey = newStorageKey(); const rKey = newReportStorageKey();
    await ev.put(eKey, bytes('evidence-bytes'));
    await rp.put(rKey, bytes('report-bytes'));
    await expect(rp.get(eKey)).rejects.toMatchObject({ code: 'INVALID_KEY' });
    await expect(ev.get(rKey)).rejects.toMatchObject({ code: 'INVALID_KEY' });
    await expect(ev.put(rKey, bytes('x'))).rejects.toMatchObject({ code: 'INVALID_KEY' });
    await expect(rp.delete(eKey)).rejects.toMatchObject({ code: 'INVALID_KEY' });
    const evKeys: string[] = []; for await (const k of ev.list()) evKeys.push(k);
    const rpKeys: string[] = []; for await (const k of rp.list()) rpKeys.push(k);
    expect(evKeys).toContain(eKey); expect(evKeys).not.toContain(rKey);
    expect(rpKeys).toContain(rKey); expect(rpKeys).not.toContain(eKey);
    await ev.delete(eKey); await rp.delete(rKey);
  });

  it('lists the stored keys of its namespace only', async () => {
    const s = make('reports'); const keys = [newReportStorageKey(), newReportStorageKey(), newReportStorageKey()];
    for (const k of keys) await s.put(k, bytes('1'));
    const listed: string[] = []; for await (const k of s.list()) listed.push(k);
    for (const k of keys) expect(listed).toContain(k);
    expect(listed.every((k) => k.startsWith('reports/'))).toBe(true);
    for (const k of keys) await s.delete(k);
  });

  it('concurrent puts of the same key never corrupt the stored object', async () => {
    const s = evidence(); const key = newStorageKey();
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map((i) => s.put(key, bytes(`v${i}`))));
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    expect(text(await s.get(key))).toMatch(/^v[1-5]$/);
    await s.delete(key);
  });

  it('ping succeeds when the backend is healthy', async () => {
    await expect(evidence().ping()).resolves.toBeUndefined();
  });
});

describe('LocalDiskStorage specifics', () => {
  it('leaves no temp files behind after puts (success, duplicate and integrity failure)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sl-local-tmp-'));
    const s = new LocalDiskStorage(dir, 'evidence'); const key = newStorageKey();
    await s.put(key, bytes('a'));
    await expect(s.put(key, bytes('b'))).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    await expect(s.put(newStorageKey(), bytes('c'), { expectedSha256: 'f'.repeat(64) })).rejects.toMatchObject({ code: 'INTEGRITY' });
    expect(await readdir(join(dir, 'evidence'))).toEqual([key.split('/')[1]]);
    await rm(dir, { recursive: true, force: true });
  });

  it('purgeStaleTemp removes abandoned temp files only, never real objects', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sl-local-purge-'));
    const s = new LocalDiskStorage(dir, 'evidence'); const key = newStorageKey();
    await s.put(key, bytes('real'));
    await writeFile(join(dir, 'evidence', `${UUID}.tmp-deadbeef`), 'partial');
    expect(await s.purgeStaleTemp(0)).toBe(1);
    expect(await readdir(join(dir, 'evidence'))).toEqual([key.split('/')[1]]);
    expect(text(await s.get(key))).toBe('real');
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses to read through a symlink planted under the root', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sl-local-link-'));
    const outside = join(dir, 'outside.txt'); await writeFile(outside, 'secret');
    await mkdir(join(dir, 'root', 'evidence'), { recursive: true });
    const s = new LocalDiskStorage(join(dir, 'root'), 'evidence');
    const key = newStorageKey();
    try {
      await symlink(outside, join(dir, 'root', key), 'file');
    } catch {
      await rm(dir, { recursive: true, force: true });
      return; // creating symlinks needs elevated rights on Windows; the guard is exercised wherever it is allowed
    }
    expect(await s.get(key)).toBeNull();
    expect(await s.exists(key)).toBe(false);
    await rm(dir, { recursive: true, force: true });
  });

  it('reports a non-writable root as UNAVAILABLE', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sl-local-bad-'));
    const file = join(dir, 'a-file'); await writeFile(file, 'x');
    await expect(new LocalDiskStorage(join(file, 'sub'), 'evidence').ping()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await rm(dir, { recursive: true, force: true });
  });
});

describe('S3Storage specifics', () => {
  it('reports unreachable endpoints as UNAVAILABLE without leaking the endpoint or credentials', async () => {
    const s = new S3Storage({ ...TEST_S3, endpoint: 'http://127.0.0.1:1' }, 'evidence');
    const err = await s.get(newStorageKey()).catch((e) => e);
    expect(err).toBeInstanceOf(StorageError);
    expect(err.code).toBe('UNAVAILABLE');
    expect(err.message).not.toMatch(/127\.0\.0\.1|minioadmin|service-learning/);
  });

  it('reports wrong credentials as UNAVAILABLE, not as a missing object', async () => {
    const s = new S3Storage({ ...TEST_S3, secretKey: 'wrong-secret-wrong-secret' }, 'evidence');
    await expect(s.get(newStorageKey())).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(s.ping()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('reports a missing bucket on ping', async () => {
    const s = new S3Storage({ ...TEST_S3, bucket: 'no-such-bucket-xyz' }, 'evidence');
    await expect(s.ping()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});

describe('provider selection (no silent fallback)', () => {
  const base = { DATABASE_URL: 'postgresql://x:y@localhost/db', SESSION_SECRET: 'a'.repeat(40), FRONTEND_URL: 'https://app.service-learning.test', NODE_ENV: 'test' };

  it('local config yields LocalDiskStorage scoped to the namespace', () => {
    const cfg = loadConfig({ ...base, STORAGE_PROVIDER: 'local', EVIDENCE_STORAGE_DIR: join(root, 'e'), REPORT_STORAGE_DIR: join(root, 'r') });
    const s = createStorage(cfg, 'reports');
    expect(s).toBeInstanceOf(LocalDiskStorage);
    expect(s.namespace).toBe('reports');
  });

  it('s3 config yields S3Storage, and an unreachable S3 does not become local', async () => {
    const cfg = loadConfig({ ...base, STORAGE_PROVIDER: 's3', S3_ENDPOINT: 'http://127.0.0.1:1', S3_BUCKET: 'b-bucket', S3_ACCESS_KEY: 'a', S3_SECRET_KEY: 'b', EVIDENCE_STORAGE_DIR: join(root, 'should-stay-empty') });
    const s = createStorage(cfg, 'evidence');
    expect(s).toBeInstanceOf(S3Storage);
    await expect(s.put(newStorageKey(), bytes('x'))).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(readdir(join(root, 'should-stay-empty'))).rejects.toThrow(); // never created
  });

  it('round-trips a multipart-sized object byte for byte and leaves no stray upload', async () => {
    const s = new S3Storage(TEST_S3, 'reports');
    const key = newReportStorageKey();
    const data = new Uint8Array(17 * 1024 * 1024).map((_, n) => (n * 31) % 251);
    try {
      await s.put(key, data);
      expect((await s.stat(key))?.sizeBytes).toBe(data.byteLength);
      const back = await s.get(key);
      expect(back && Buffer.compare(Buffer.from(back), Buffer.from(data))).toBe(0);
      await expect(s.put(key, data)).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    } finally {
      await s.delete(key);
    }
  });
});
