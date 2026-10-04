// Mirrors EVIDENCE_* in packages/validation (kept local so the browser bundle does not pull in zod).
// UI pre-checks only: the API is authoritative and re-validates the file's real content and size.
export const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;
export const EVIDENCE_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
