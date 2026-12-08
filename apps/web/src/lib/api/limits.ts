// The evidence contract (kinds, caps, MIME types and aliases) comes from the shared zod-free module, so the
// web pre-checks and the API accept the same declared types. UI pre-checks only: the API is authoritative and
// re-validates the file's real content and size.
import {
  EVIDENCE_ALLOWED_MIME_TYPES,
  EVIDENCE_EXTENSION_TYPES,
  EVIDENCE_MAX_BYTES_BY_KIND,
  EVIDENCE_MIME_KINDS,
  isUndeclaredMimeType,
  normalizeEvidenceMimeType,
  type EvidenceKind,
} from '@service-learning/validation/evidence';

export {
  EVIDENCE_ALLOWED_MIME_TYPES,
  EVIDENCE_MAX_BYTES,
  EVIDENCE_MAX_BYTES_BY_KIND,
  EVIDENCE_MIME_KINDS,
  normalizeEvidenceMimeType,
} from '@service-learning/validation/evidence';
export type { EvidenceKind, EvidenceMimeType } from '@service-learning/validation/evidence';

const MB = 1024 * 1024;

export function evidenceKindOf(declared: string | null | undefined): EvidenceKind | null {
  const mime = normalizeEvidenceMimeType(declared);
  return mime ? EVIDENCE_MIME_KINDS[mime] : null;
}

/**
 * The kind of a chosen file. A declared type decides; when the browser gives none (or the generic binary
 * type), the extension is used. 'unknown' means neither tells us, so the server decides from the bytes.
 */
export function evidenceKindOfFile(file: Pick<File, 'name' | 'type'>): EvidenceKind | 'unknown' | null {
  if (!isUndeclaredMimeType(file.type)) return evidenceKindOf(file.type);
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  const mime = EVIDENCE_EXTENSION_TYPES[ext];
  return mime ? EVIDENCE_MIME_KINDS[mime] : 'unknown';
}

export const EVIDENCE_ACCEPT_ATTRIBUTE = [
  ...EVIDENCE_ALLOWED_MIME_TYPES,
  ...Object.keys(EVIDENCE_EXTENSION_TYPES).map((ext) => `.${ext}`),
].join(',');

export function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / MB)} MB`;
}

/**
 * The message shown when a chosen file is over its kind's cap, or null when it fits. Videos get
 * compression steps, because a phone recording passes 50 MB in about a minute.
 */
export function evidenceSizeProblem(kind: EvidenceKind, bytes: number): string | null {
  const limit = EVIDENCE_MAX_BYTES_BY_KIND[kind];
  if (bytes <= limit) return null;
  const size = `${Math.ceil(bytes / MB)} MB`;
  if (kind === 'VIDEO') {
    return `This video is ${size}. Videos can be up to ${formatMegabytes(limit)}. `
      + 'Compress it first (a video compressor app, or export it at 720p), or trim it to the part that matters, then upload the smaller file.';
  }
  return `This file is ${size}. ${kind === 'AUDIO' ? 'Audio' : 'Photos and PDFs'} can be up to ${formatMegabytes(limit)}.`;
}
