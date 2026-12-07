import { EVIDENCE_MIME_KINDS, normalizeEvidenceMimeType } from '@service-learning/validation';
import type { EvidenceKind, EvidenceMimeType } from '@service-learning/validation';

/**
 * Server-side classification of uploaded evidence from its *bytes*. The client-declared MIME type and
 * file name are never trusted as the security boundary; they are only compared against what we detect.
 *
 * Some containers carry either sound or picture (WebM, MP4, Ogg). For those the bytes prove the container
 * and the declared type only chooses between the audio and video form of that same container; a declared
 * type from any other container is a mismatch.
 */
export type SniffedFile = { mimeType: EvidenceMimeType; type: EvidenceKind };

const startsWith = (b: Uint8Array, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);
const ascii = (b: Uint8Array, start: number, end: number) => String.fromCharCode(...b.subarray(start, end));

function pick(candidates: EvidenceMimeType[], declared: string | undefined): SniffedFile {
  const normalized = declared ? normalizeEvidenceMimeType(declared) : null;
  const mimeType = normalized && candidates.includes(normalized) ? normalized : candidates[0]!;
  return { mimeType, type: EVIDENCE_MIME_KINDS[mimeType] };
}
const fixed = (mimeType: EvidenceMimeType): SniffedFile => ({ mimeType, type: EVIDENCE_MIME_KINDS[mimeType] });

export function sniffEvidenceFile(b: Uint8Array, declaredType?: string): SniffedFile | null {
  if (b.length >= 3 && startsWith(b, [0xff, 0xd8, 0xff])) return fixed('image/jpeg');
  if (b.length >= 8 && startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return fixed('image/png');
  if (b.length >= 12 && startsWith(b, [0x52, 0x49, 0x46, 0x46])) {
    // RIFF <size> WEBP | WAVE
    if (startsWith(b, [0x57, 0x45, 0x42, 0x50], 8)) return fixed('image/webp');
    if (startsWith(b, [0x57, 0x41, 0x56, 0x45], 8)) return fixed('audio/wav');
    return null;
  }
  if (b.length >= 5 && startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return fixed('application/pdf');
  // EBML header (Matroska/WebM): the DocType sits in the first few dozen bytes.
  if (b.length >= 4 && startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) {
    const head = ascii(b, 4, Math.min(b.length, 64));
    if (!head.includes('webm') && !head.includes('matroska')) return null;
    return pick(['video/webm', 'audio/webm'], declaredType);
  }
  // ISO base media (MP4, M4A, MOV): <size> "ftyp" <major brand>
  if (b.length >= 12 && startsWith(b, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = ascii(b, 8, 12);
    if (brand === 'qt  ') return pick(['video/quicktime', 'video/mp4'], declaredType);
    if (brand === 'M4A ' || brand === 'M4B ') return fixed('audio/mp4');
    return pick(['video/mp4', 'audio/mp4', 'video/quicktime'], declaredType);
  }
  if (b.length >= 4 && startsWith(b, [0x4f, 0x67, 0x67, 0x53])) return fixed('audio/ogg'); // "OggS"
  // MP3: an ID3v2 tag, or a bare MPEG audio frame sync with a valid (non-reserved) layer.
  if (b.length >= 3 && startsWith(b, [0x49, 0x44, 0x33])) return fixed('audio/mpeg');
  if (b.length >= 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x06) !== 0) return fixed('audio/mpeg');
  return null;
}

/**
 * The client file name is display metadata only (storage keys are server-generated). Strip any path,
 * control characters and separators so it is safe to echo in a header or UI; never empty.
 */
export function safeDisplayFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').replace(/^\.+/, '').trim().slice(0, 200);
  return cleaned || 'file';
}
