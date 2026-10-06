import { createHash } from 'node:crypto';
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
export async function reconcileNamespace(storage: ManagedArtifactStorage, known: KnownBlob[], options: ReconcileOptions = {}): Promise<{ checked: number; findings: Finding[] }> {
  const findings: Finding[] = [];
  const byKey = new Map(known.map((k) => [k.key, k]));
  const present = new Set<string>();
  for await (const key of storage.list()) present.add(key);

  for (const k of known) {
    const there = present.has(k.key);
    if (k.deleted) {
      if (there) findings.push({ kind: 'DELETED_BLOB_PRESENT', key: k.key });
      continue;
    }
    if (!there) {
      findings.push({ kind: 'MISSING_BLOB', key: k.key });
      continue;
    }
    if (options.verify) {
      const bytes = await storage.get(k.key);
      if (!bytes) findings.push({ kind: 'MISSING_BLOB', key: k.key });
      else if (bytes.byteLength !== k.sizeBytes) findings.push({ kind: 'SIZE_MISMATCH', key: k.key });
      else if (createHash('sha256').update(bytes).digest('hex') !== k.contentSha256) findings.push({ kind: 'CHECKSUM_MISMATCH', key: k.key });
    }
  }
  for (const key of present) if (!byKey.has(key)) findings.push({ kind: 'ORPHAN_BLOB', key });

  findings.sort((a, b) => (a.kind === b.kind ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : a.kind < b.kind ? -1 : 1));
  return { checked: present.size + known.length, findings };
}
