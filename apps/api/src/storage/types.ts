/**
 * Binary storage behind a small interface: the database holds metadata and a stable key, never bytes,
 * and no domain code knows which backend serves them (docs/architecture-decisions.md ADR 6/15/21/22).
 * It is deliberately domain-neutral: evidence uploads and generated report artifacts both sit behind it,
 * each in its own key namespace.
 */
export interface PutOptions {
  /** Lower-case hex SHA-256 the caller expects the bytes to have; a mismatch is a StorageError('INTEGRITY'). */
  expectedSha256?: string;
}

export interface ArtifactStorage {
  /** Write-once: writing an existing key is StorageError('ALREADY_EXISTS'). On failure nothing is left behind. */
  put(key: string, data: Uint8Array, options?: PutOptions): Promise<void>;
  /** Returns null when the object does not exist. */
  get(key: string): Promise<Uint8Array | null>;
  /** Idempotent: deleting a missing object is not an error. */
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}
/** Kept so evidence code reads as before; evidence is just one user of the abstraction. */
export type EvidenceStorage = ArtifactStorage;

export type StorageNamespace = 'evidence' | 'reports';

/** What the factory returns: the domain interface plus the operational surface (health, listing, size). */
export interface ManagedArtifactStorage extends ArtifactStorage {
  readonly provider: 'local' | 's3';
  /** null = unscoped (accepts both namespaces); the factory always returns a scoped store. */
  readonly namespace: StorageNamespace | null;
  /** Throws StorageError('UNAVAILABLE') when the backend cannot serve requests. Used by readiness. */
  ping(): Promise<void>;
  /** Size of a stored object, or null when absent. Cheap (no body transfer). */
  stat(key: string): Promise<{ sizeBytes: number } | null>;
  /** Every key currently stored in this namespace (order unspecified). For reconciliation only. */
  list(): AsyncIterable<string>;
  /** Like list(), with each object's last-modified time. Lets cleanup spare blobs that may still be mid-upload. */
  listWithAge(): AsyncIterable<{ key: string; lastModified: Date }>;
}
