import { getConfig, type AppConfig } from '../config';
import { LocalDiskStorage } from './local';
import { S3Storage } from './s3';
import type { ManagedArtifactStorage, StorageNamespace } from './types';

export * from './errors';
export * from './keys';
export * from './types';
export { LocalDiskStorage } from './local';
export { S3Storage } from './s3';

/**
 * Provider selection is explicit (STORAGE_PROVIDER) and never silently falls back: an unreachable S3
 * is an error surfaced by readiness and by the failing request, not a reason to write to local disk.
 */
export function createStorage(config: Pick<AppConfig, 'storage' | 'evidenceStorageDir' | 'reportStorageDir'>, namespace: StorageNamespace): ManagedArtifactStorage {
  if (config.storage.provider === 's3') {
    if (!config.storage.s3) throw new Error('STORAGE_PROVIDER=s3 without S3 configuration');
    return new S3Storage(config.storage.s3, namespace);
  }
  return new LocalDiskStorage(namespace === 'evidence' ? config.evidenceStorageDir : config.reportStorageDir, namespace);
}

let cachedEvidence: ManagedArtifactStorage | undefined;
export function getEvidenceStorage(): ManagedArtifactStorage {
  return (cachedEvidence ??= createStorage(getConfig(), 'evidence'));
}

let cachedReports: ManagedArtifactStorage | undefined;
/** Generated report artifacts: a separate namespace (and, locally, a separate root) so lifecycle/retention can differ. */
export function getReportStorage(): ManagedArtifactStorage {
  return (cachedReports ??= createStorage(getConfig(), 'reports'));
}
