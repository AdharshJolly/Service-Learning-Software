/**
 * Typed storage failures. Messages are safe to log and never contain paths, bucket names, endpoints or
 * credentials; the original error (if any) is kept on `cause` for server-side debugging only.
 */
export type StorageErrorCode =
  /** The key is not a server-generated key for this namespace (traversal attempts land here). */
  | 'INVALID_KEY'
  /** put() on a key that already holds an object (objects are write-once). */
  | 'ALREADY_EXISTS'
  /** Bytes did not match the expected SHA-256 or the stored size. */
  | 'INTEGRITY'
  /** The backend could not be reached or refused the request (network, auth, 5xx, timeout). */
  | 'UNAVAILABLE';

export class StorageError extends Error {
  constructor(public readonly code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StorageError';
  }
}
