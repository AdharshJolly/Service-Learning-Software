// Mirrors EVIDENCE_* in packages/validation (kept local so the browser bundle does not pull in zod).
// UI pre-checks only: the API is authoritative and re-validates the file's real content and size.
export type EvidenceKind = 'PHOTO' | 'DOCUMENT' | 'VIDEO' | 'AUDIO';

const MB = 1024 * 1024;

export const EVIDENCE_MAX_BYTES_BY_KIND: Record<EvidenceKind, number> = {
  PHOTO: 5 * MB,
  DOCUMENT: 5 * MB,
  AUDIO: 15 * MB,
  VIDEO: 50 * MB,
};

export const EVIDENCE_MAX_BYTES = EVIDENCE_MAX_BYTES_BY_KIND.VIDEO;

export const EVIDENCE_MIME_KINDS = {
  'image/jpeg': 'PHOTO',
  'image/png': 'PHOTO',
  'image/webp': 'PHOTO',
  'application/pdf': 'DOCUMENT',
  'video/webm': 'VIDEO',
  'video/mp4': 'VIDEO',
  'video/quicktime': 'VIDEO',
  'audio/webm': 'AUDIO',
  'audio/ogg': 'AUDIO',
  'audio/mpeg': 'AUDIO',
  'audio/mp4': 'AUDIO',
  'audio/wav': 'AUDIO',
} as const satisfies Record<string, EvidenceKind>;

export type EvidenceMimeType = keyof typeof EVIDENCE_MIME_KINDS;

export const EVIDENCE_ALLOWED_MIME_TYPES = Object.keys(EVIDENCE_MIME_KINDS) as EvidenceMimeType[];

const MIME_ALIASES: Record<string, EvidenceMimeType> = {
  'image/jpg': 'image/jpeg',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/aac': 'audio/mp4',
  'audio/mp3': 'audio/mpeg',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'video/x-m4v': 'video/mp4',
  'application/ogg': 'audio/ogg',
};

/** Strips codec parameters and maps browser aliases to the canonical type, or null when unsupported. */
export function normalizeEvidenceMimeType(declared: string | null | undefined): EvidenceMimeType | null {
  if (!declared) return null;
  const base = declared.split(';')[0]!.trim().toLowerCase();
  if (base in EVIDENCE_MIME_KINDS) return base as EvidenceMimeType;
  return MIME_ALIASES[base] ?? null;
}

export function evidenceKindOf(declared: string | null | undefined): EvidenceKind | null {
  const mime = normalizeEvidenceMimeType(declared);
  return mime ? EVIDENCE_MIME_KINDS[mime] : null;
}

export const EVIDENCE_ACCEPT_ATTRIBUTE = [
  ...EVIDENCE_ALLOWED_MIME_TYPES,
  '.jpg', '.jpeg', '.png', '.webp', '.pdf', '.webm', '.mp4', '.mov', '.m4a', '.mp3', '.ogg', '.wav',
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
