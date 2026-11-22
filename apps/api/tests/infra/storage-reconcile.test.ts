import { beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalDiskStorage, S3Storage } from '../../src/storage';
import { reconcileNamespace, sweepNamespace } from '../../src/storage/reconcile';
import { TEST_S3 } from '../support/infra-env';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const bytes = (s: string) => new TextEncoder().encode(s);

async function scenario(storage: LocalDiskStorage | S3Storage) {
  const k = () => `evidence/${randomUUID()}`;
  const good = k(), missing = k(), orphan = k(), deleted = k(), tampered = k();
  const data = bytes('good-bytes');
  await storage.put(good, data);
  await storage.put(orphan, bytes('orphan'));
  await storage.put(deleted, bytes('should-be-gone'));
  await storage.put(tampered, bytes('actual'));
  const known = [
    { key: good, sizeBytes: data.length, contentSha256: sha(data) },
    { key: missing, sizeBytes: 3, contentSha256: sha(bytes('abc')) },
    { key: deleted, sizeBytes: 1, contentSha256: sha(bytes('x')), deleted: true },
    { key: tampered, sizeBytes: 6, contentSha256: sha(bytes('forged')) },
  ];
  return { good, missing, orphan, deleted, tampered, known };
}

describe.each(['local', 's3'] as const)('reconcileNamespace (%s)', (name) => {
  let storage: LocalDiskStorage | S3Storage;
  beforeAll(async () => {
    if (name === 's3') {
      await new S3Storage(TEST_S3).ensureBucket();
      storage = new S3Storage(TEST_S3, 'evidence');
    } else {
      storage = new LocalDiskStorage(await mkdtemp(join(tmpdir(), 'reconcile-')), 'evidence');
    }
  });

  // The s3 bucket is shared with other tests, so assertions look only at this scenario's keys.
  const mine = (s: Awaited<ReturnType<typeof scenario>>) => (f: { key: string }) =>
    [s.good, s.missing, s.orphan, s.deleted, s.tampered].includes(f.key);

  it('reports missing, orphan and leftover-deleted blobs deterministically, without deleting anything', async () => {
    const s = await scenario(storage);
    const first = (await reconcileNamespace(storage, s.known)).findings.filter(mine(s));
    expect(first).toEqual([
      { kind: 'DELETED_BLOB_PRESENT', key: s.deleted },
      { kind: 'MISSING_BLOB', key: s.missing },
      { kind: 'ORPHAN_BLOB', key: s.orphan },
    ]);
    expect((await reconcileNamespace(storage, s.known)).findings.filter(mine(s))).toEqual(first);
    expect(await storage.exists(s.orphan)).toBe(true);
    expect(await storage.exists(s.deleted)).toBe(true);
  });

  it('--verify also catches checksum mismatches and passes intact blobs', async () => {
    const s = await scenario(storage);
    const r = await reconcileNamespace(storage, s.known, { verify: true });
    expect(r.findings).toContainEqual({ kind: 'CHECKSUM_MISMATCH', key: s.tampered });
    expect(r.findings.some((f) => f.key === s.good)).toBe(false);
  });

  // The sweep deletes, so it only ever sees this scenario's keys (the s3 bucket is shared with other tests).
  const scoped = (s: Awaited<ReturnType<typeof scenario>>) => {
    const own = new Set([s.good, s.missing, s.orphan, s.deleted, s.tampered]);
    return new Proxy(storage, {
      get(target, prop, receiver) {
        if (prop === 'listWithAge') {
          return async function* () { for await (const e of target.listWithAge()) if (own.has(e.key)) yield e; };
        }
        const v = Reflect.get(target, prop, receiver);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    }) as typeof storage;
  };

  it('sweep spares a fresh unreferenced blob but removes a soft-deleted one, never touching a live blob', async () => {
    const s = await scenario(storage);
    const r = await sweepNamespace(scoped(s), s.known, { minAgeMs: 3_600_000 });
    expect(r.deleted).toEqual([s.deleted]);
    expect(r.spared).toEqual([s.orphan]);
    expect(await storage.exists(s.deleted)).toBe(false);
    expect(await storage.exists(s.orphan)).toBe(true);
    expect(await storage.exists(s.good)).toBe(true);
    expect(await storage.exists(s.tampered)).toBe(true);
  });

  it('sweep deletes an unreferenced blob once it is old enough, and dry-run changes nothing', async () => {
    const s = await scenario(storage);
    const later = () => new Date(Date.now() + 2 * 3_600_000);
    const dry = await sweepNamespace(scoped(s), s.known, { minAgeMs: 3_600_000, now: later, dryRun: true });
    expect(dry.deleted).toEqual([s.deleted, s.orphan].sort());
    expect(await storage.exists(s.orphan)).toBe(true);
    const real = await sweepNamespace(scoped(s), s.known, { minAgeMs: 3_600_000, now: later });
    expect(real.deleted).toEqual(dry.deleted);
    expect(await storage.exists(s.orphan)).toBe(false);
    expect(await storage.exists(s.good)).toBe(true);
  });
});
