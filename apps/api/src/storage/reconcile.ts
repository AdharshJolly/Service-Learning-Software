import { createHash } from 'node:crypto';
import { compareCodePoint } from '../domain/compare';
import type { ManagedArtifactStorage } from './types';

export interface KnownBlob {
  key: string;
  sizeBytes: number;
  contentSha256: string;
  /** Soft-deleted evidence: the blob is supposed to be gone. */
  deleted?: boolean;
}

export type FindingKind =
  /** A live DB row points at a blob that does not exist. Data loss: restore from backup. */
  | 'MISSING_BLOB'
  /** A blob exists that no DB row references. Usually a crash between blob write and DB insert. */
  | 'ORPHAN_BLOB'
  /** A soft-deleted row whose blob is still present (the post-delete cleanup did not run). */
  | 'DELETED_BLOB_PRESENT'
  /** --verify only: stored bytes differ from the recorded size or SHA-256. */
  | 'SIZE_MISMATCH'
  | 'CHECKSUM_MISMATCH';

export interface Finding {
  kind: FindingKind;
  key: string;
}

export interface ReconcileOptions {
  /** Read every referenced blob and compare size + SHA-256 (slow; transfers all bytes). */
  verify?: boolean;
}

/**
 * Report-only comparison of DB rows against stored blobs for one namespace. Deterministic (findings sorted
 * by kind then key). Never deletes: an unreferenced blob can be an upload that is mid-flight (blob-first,
 * then DB), so deletion is an operator decision after reviewing the list.
 */
/** --verify: read the blob and compare size + SHA-256. Returns the finding, or null when the bytes match. */
async function verifyBlob(storage: ManagedArtifactStorage, k: KnownBlob): Promise<Finding | null> {
  const bytes = await storage.get(k.key);
  if (!bytes) return { kind: 'MISSING_BLOB', key: k.key };
  if (bytes.byteLength !== k.sizeBytes) return { kind: 'SIZE_MISMATCH', key: k.key };
  if (createHash('sha256').update(bytes).digest('hex') !== k.contentSha256) return { kind: 'CHECKSUM_MISMATCH', key: k.key };
  return null;
}

async function checkKnown(storage: ManagedArtifactStorage, k: KnownBlob, there: boolean, verify: boolean): Promise<Finding | null> {
  if (k.deleted) return there ? { kind: 'DELETED_BLOB_PRESENT', key: k.key } : null;
  if (!there) return { kind: 'MISSING_BLOB', key: k.key };
  return verify ? verifyBlob(storage, k) : null;
}

export async function reconcileNamespace(storage: ManagedArtifactStorage, known: KnownBlob[], options: ReconcileOptions = {}): Promise<{ checked: number; findings: Finding[] }> {
  const findings: Finding[] = [];
  const byKey = new Map(known.map((k) => [k.key, k]));
  const present = new Set<string>();
  for await (const key of storage.list()) present.add(key);

  await known.reduce<Promise<void>>((prev, k) => prev.then(async () => {
    const finding = await checkKnown(storage, k, present.has(k.key), options.verify === true);
    if (finding) findings.push(finding);
  }), Promise.resolve());
  for (const key of present) if (!byKey.has(key)) findings.push({ kind: 'ORPHAN_BLOB', key });

  findings.sort((a, b) => compareCodePoint(a.kind, b.kind) || compareCodePoint(a.key, b.key));
  return { checked: present.size + known.length, findings };
}
export interface SweepOptions {
  /** Orphans younger than this are spared: they may be uploads whose DB row is not committed yet. */
  minAgeMs: number;
  now?: () => Date;
  /** List what would be deleted without deleting it. */
  dryRun?: boolean;
}

export interface SweepResult {
  deleted: string[];
  /** Orphans too young to delete safely yet. */
  spared: string[];
}

/**
 * Deletes blobs the database no longer needs: soft-deleted rows whose blob survived (the row is the authority, any age),
 * and unreferenced blobs older than `minAgeMs`. It never touches a key a live row references, so MISSING_BLOB and
 * checksum findings (real data problems) are left for an operator. The grace period is what makes a blob-first,
 * row-second upload safe, so `known` may be read before the listing.
 */
export async function sweepNamespace(storage: ManagedArtifactStorage, known: KnownBlob[], options: SweepOptions): Promise<SweepResult> {
  const now = (options.now ?? (() => new Date()))().getTime();
  const byKey = new Map(known.map((k) => [k.key, k]));
  const result: SweepResult = { deleted: [], spared: [] };
  for await (const { key, lastModified } of storage.listWithAge()) {
    const row = byKey.get(key);
    if (row && !row.deleted) continue; // live reference
    // Clamp: backend clocks can sit slightly ahead of ours.
    const old = Math.max(0, now - lastModified.getTime()) >= options.minAgeMs;
    if (!row && !old) { result.spared.push(key); continue; }
    if (!options.dryRun) await storage.delete(key);
    result.deleted.push(key);
  }
  result.deleted.sort(compareCodePoint);
  result.spared.sort(compareCodePoint);
  return result;
}
