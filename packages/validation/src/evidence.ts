// Evidence file contract shared by the API and the web app. Kept free of zod so the browser bundle can import
// it at runtime (`@service-learning/validation/evidence`). The API re-validates everything from the file bytes.

export type EvidenceKind = 'PHOTO' | 'DOCUMENT' | 'VIDEO' | 'AUDIO';
const MB = 1024 * 1024;
/** Per-kind size caps, checked after the server has identified the file from its bytes. */
export const EVIDENCE_MAX_BYTES_BY_KIND: Record<EvidenceKind, number> = {
  PHOTO: 5 * MB, DOCUMENT: 5 * MB, AUDIO: 15 * MB, VIDEO: 50 * MB,
};
/** The largest accepted upload of any kind (the transport-level cap). */
export const EVIDENCE_MAX_BYTES = EVIDENCE_MAX_BYTES_BY_KIND.VIDEO;
export const EVIDENCE_MAX_PER_VISIT = 20;
export const EVIDENCE_MIME_KINDS = {
  'image/jpeg': 'PHOTO', 'image/png': 'PHOTO', 'image/webp': 'PHOTO',
  'application/pdf': 'DOCUMENT',
  'video/webm': 'VIDEO', 'video/mp4': 'VIDEO', 'video/quicktime': 'VIDEO',
  'audio/webm': 'AUDIO', 'audio/ogg': 'AUDIO', 'audio/mpeg': 'AUDIO', 'audio/mp4': 'AUDIO', 'audio/wav': 'AUDIO',
} as const satisfies Record<string, EvidenceKind>;
export type EvidenceMimeType = keyof typeof EVIDENCE_MIME_KINDS;
export const EVIDENCE_ALLOWED_MIME_TYPES = Object.keys(EVIDENCE_MIME_KINDS) as EvidenceMimeType[];
/** Browser and OS aliases for the canonical types above. */
const EVIDENCE_MIME_ALIASES: Record<string, EvidenceMimeType> = {
  'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg',
  'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4', 'audio/aac': 'audio/mp4',
  'audio/mp3': 'audio/mpeg', 'audio/x-wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/vnd.wave': 'audio/wav',
  'video/x-m4v': 'video/mp4', 'application/ogg': 'audio/ogg',
};

/** Canonical evidence MIME type for a declared one (parameters such as `;codecs=opus` are dropped), or null. */
export function normalizeEvidenceMimeType(declared: string | null | undefined): EvidenceMimeType | null {
  if (!declared) return null;
  const base = declared.split(';')[0]!.trim().toLowerCase();
  if (base in EVIDENCE_MIME_KINDS) return base as EvidenceMimeType;
  return EVIDENCE_MIME_ALIASES[base] ?? null;
}

/**
 * True when a declared type says nothing about the content: absent, empty, or the generic binary type a
 * browser sends for a file it could not classify. The server then trusts the bytes alone.
 */
export function isUndeclaredMimeType(declared: string | null | undefined): boolean {
  if (!declared) return true;
  const base = declared.split(';')[0]!.trim().toLowerCase();
  return base === '' || base === 'application/octet-stream';
}

/** File-name extensions the picker offers, mapped to their canonical type (used when the browser gives none). */
export const EVIDENCE_EXTENSION_TYPES: Record<string, EvidenceMimeType> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf',
  webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime',
  m4a: 'audio/mp4', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
};
