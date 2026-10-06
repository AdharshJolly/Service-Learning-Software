import { beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalDiskStorage, S3Storage } from '../../src/storage';
import { reconcileNamespace } from '../../src/storage/reconcile';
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
});
