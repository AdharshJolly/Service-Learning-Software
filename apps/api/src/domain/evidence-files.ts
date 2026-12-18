import { EVIDENCE_MIME_KINDS, normalizeEvidenceMimeType } from '@service-learning/validation';
import type { EvidenceKind, EvidenceMimeType } from '@service-learning/validation';

/**
 * Server-side classification of uploaded evidence from its *bytes*. The client-declared MIME type and
 * file name are never trusted as the security boundary; they are only compared against what we detect.
 *
 * WebM and MP4 can carry sound or picture. Their track headers decide: a video track means video, sound
 * tracks only mean audio. The declared type only chooses between forms the bytes allow (MP4 or MOV for an
 * ISO video, or either form when the track headers cannot be read), so audio-only bytes never become video.
 */
export type SniffedFile = { mimeType: EvidenceMimeType; type: EvidenceKind };

const startsWith = (b: Uint8Array, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);
const ascii = (b: Uint8Array, start: number, end: number) => String.fromCodePoint(...b.subarray(start, end));
const u32 = (b: Uint8Array, p: number) => ((b[p]! << 24) >>> 0) + (b[p + 1]! << 16) + (b[p + 2]! << 8) + b[p + 3]!;

function pick(candidates: EvidenceMimeType[], declared: string | undefined): SniffedFile {
  const normalized = declared ? normalizeEvidenceMimeType(declared) : null;
  const mimeType = normalized && candidates.includes(normalized) ? normalized : candidates[0]!;
  return { mimeType, type: EVIDENCE_MIME_KINDS[mimeType] };
}
const fixed = (mimeType: EvidenceMimeType): SniffedFile => ({ mimeType, type: EVIDENCE_MIME_KINDS[mimeType] });

type Tracks = { video: boolean; audio: boolean };

// ---------- EBML (WebM / Matroska) ----------

const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const TRACK_TYPE = 0x83;
const CLUSTER = 0x1f43b675;

/** An element ID (marker bits kept, 1-4 bytes) and its data size (null = unknown size). */
function ebmlElement(b: Uint8Array, p: number): { id: number; size: number | null; data: number } | null {
  const first = b[p];
  if (first === undefined || first === 0) return null;
  const idLen = Math.clz32(first) - 23;
  if (idLen > 4 || p + idLen > b.length) return null;
  let id = 0;
  for (let i = 0; i < idLen; i++) id = id * 256 + b[p + i]!;
  const s = p + idLen;
  const sFirst = b[s];
  if (sFirst === undefined || sFirst === 0) return null;
  const sizeLen = Math.clz32(sFirst) - 23;
  if (s + sizeLen > b.length) return null;
  let size = sFirst & (0xff >> sizeLen);
  let allOnes = size === 0xff >> sizeLen;
  for (let i = 1; i < sizeLen; i++) {
    const v = b[s + i]!;
    if (v !== 0xff) allOnes = false;
    size = size * 256 + v;
  }
  return { id, size: allOnes ? null : size, data: s + sizeLen };
}

/** Child elements in [start, end). Stops at the first malformed element. */
function* ebmlChildren(b: Uint8Array, start: number, end: number) {
  let p = start;
  for (let n = 0; p < end && n < 10_000; n++) {
    const el = ebmlElement(b, p);
    if (!el) return;
    const elEnd = el.size === null ? end : el.data + el.size;
    if (elEnd > end) return;
    yield { id: el.id, data: el.data, end: elEnd };
    p = elEnd;
  }
}

function trackKinds(b: Uint8Array, tracks: { data: number; end: number }): Tracks {
  const found: Tracks = { video: false, audio: false };
  for (const entry of ebmlChildren(b, tracks.data, tracks.end)) {
    if (entry.id !== TRACK_ENTRY) continue;
    for (const field of ebmlChildren(b, entry.data, entry.end)) {
      if (field.id !== TRACK_TYPE || field.end - field.data !== 1) continue;
      if (b[field.data] === 1) found.video = true;
      if (b[field.data] === 2) found.audio = true;
    }
  }
  return found;
}

/** The Tracks element of the first Segment, or null when media data comes first or there is no Segment. */
function findTracksElement(b: Uint8Array, segment: { data: number; end: number }) {
  for (const child of ebmlChildren(b, segment.data, segment.end)) {
    if (child.id === CLUSTER) return null; // tracks always precede the media data
    if (child.id === TRACKS) return child;
  }
  return null;
}

export function webmTracks(b: Uint8Array): Tracks | null {
  for (const top of ebmlChildren(b, 0, b.length)) {
    if (top.id === EBML_HEADER) continue;
    if (top.id !== SEGMENT) return null;
    const tracks = findTracksElement(b, top);
    return tracks ? trackKinds(b, tracks) : null;
  }
  return null;
}

// ---------- ISO base media (MP4 / M4A / MOV) ----------

type Box = { type: string; data: number; end: number };

/** Boxes in [start, end). Stops at the first box whose size does not fit. */
function* isoBoxes(b: Uint8Array, start: number, end: number): Generator<Box> {
  let p = start;
  for (let n = 0; p + 8 <= end && n < 10_000; n++) {
    let size = u32(b, p);
    const type = ascii(b, p + 4, p + 8);
    let header = 8;
    if (size === 1) {
      if (p + 16 > end) return;
      size = u32(b, p + 8) * 2 ** 32 + u32(b, p + 12);
      header = 16;
    } else if (size === 0) {
      size = end - p;
    }
    if (size < header || p + size > end) return;
    yield { type, data: p + header, end: p + size };
    p += size;
  }
}

const child = (b: Uint8Array, box: Box, type: string) => {
  for (const c of isoBoxes(b, box.data, box.end)) if (c.type === type) return c;
  return null;
};

/** The track handler types ('vide', 'soun', ...) declared in the movie header, or null without a moov box. */
export function isoTracks(b: Uint8Array): Tracks | null {
  let moov: Box | null = null;
  for (const box of isoBoxes(b, 0, b.length)) if (box.type === 'moov') moov = box;
  if (!moov) return null;
  const found: Tracks = { video: false, audio: false };
  for (const trak of isoBoxes(b, moov.data, moov.end)) {
    if (trak.type !== 'trak') continue;
    const mdia = child(b, trak, 'mdia');
    const hdlr = mdia && child(b, mdia, 'hdlr');
    // hdlr: version/flags (4), pre_defined or QuickTime component type (4), handler type (4).
    if (!hdlr || hdlr.data + 12 > hdlr.end) continue;
    const handler = ascii(b, hdlr.data + 8, hdlr.data + 12);
    if (handler === 'vide') found.video = true;
    if (handler === 'soun') found.audio = true;
  }
  return found;
}

/** ISO brands for movies and sound (MP4 family, M4A/M4B/M4V, QuickTime, 3GP). */
const MEDIA_BRANDS = new Set([
  'isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'iso7', 'iso8', 'iso9', 'mp41', 'mp42', 'mp71', 'avc1', 'dash',
  'M4A ', 'M4B ', 'M4V ', 'M4VH', 'M4VP', 'qt  ', '3gp4', '3gp5', '3gp6', '3g2a', 'mmp4', 'MSNV', 'f4v ',
]);
/** Still-image formats that share the ISO container (AVIF, HEIF/HEIC); never accepted as evidence media. */
const IMAGE_BRANDS = new Set(['avif', 'avis', 'heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

function isoMedia(b: Uint8Array, declared: string | undefined, quicktime: boolean): SniffedFile | null {
  const tracks = isoTracks(b);
  if (tracks?.video) return quicktime ? fixed('video/quicktime') : pick(['video/mp4', 'video/quicktime'], declared);
  if (tracks?.audio) return fixed('audio/mp4');
  if (quicktime) return fixed('video/quicktime');
  return pick(['video/mp4', 'audio/mp4', 'video/quicktime'], declared);
}

/** How many compatible brands of an ftyp box are checked. */
const MAX_COMPATIBLE_BRANDS = 64;

/** QuickTime files written without an ftyp box start straight with one of these atoms. */
const QUICKTIME_LEADING_ATOMS = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

function sniffRiff(b: Uint8Array): SniffedFile | null {
  // RIFF <size> WEBP | WAVE
  if (startsWith(b, [0x57, 0x45, 0x42, 0x50], 8)) return fixed('image/webp');
  if (startsWith(b, [0x57, 0x41, 0x56, 0x45], 8)) return fixed('audio/wav');
  return null;
}

/** EBML header (Matroska/WebM): the DocType sits in the first few dozen bytes; the tracks decide the kind. */
function sniffEbml(b: Uint8Array, declaredType?: string): SniffedFile | null {
  const head = ascii(b, 4, Math.min(b.length, 64));
  if (!head.includes('webm') && !head.includes('matroska')) return null;
  const tracks = webmTracks(b);
  if (tracks?.video) return fixed('video/webm');
  if (tracks?.audio) return fixed('audio/webm');
  return pick(['video/webm', 'audio/webm'], declaredType);
}

/** Whether the ftyp brands mark a sound or movie file. Capped so a huge declared box cannot cost a loop over the whole file. */
function hasMediaBrand(b: Uint8Array, size: number, major: string): boolean {
  if (MEDIA_BRANDS.has(major)) return true;
  const end = Math.min(size, 16 + 4 * MAX_COMPATIBLE_BRANDS);
  for (let p = 16; p + 4 <= end; p += 4) if (MEDIA_BRANDS.has(ascii(b, p, p + 4))) return true;
  return false;
}

/** ISO base media (MP4, M4A, MOV): <size> "ftyp" <major brand> <minor version> <compatible brands...> */
function sniffFtyp(b: Uint8Array, declaredType?: string): SniffedFile | null {
  const size = u32(b, 0);
  if (size < 16 || size > b.length || size % 4 !== 0) return null;
  const major = ascii(b, 8, 12);
  if (IMAGE_BRANDS.has(major) || !hasMediaBrand(b, size, major)) return null;
  if (major === 'M4A ' || major === 'M4B ') return fixed('audio/mp4');
  return isoMedia(b, declaredType, major === 'qt  ');
}

/** Older QuickTime files have no ftyp box: accept them only when a movie header is present. */
function sniffBareQuickTime(b: Uint8Array, declaredType?: string): SniffedFile | null {
  const first = u32(b, 0);
  if ((first === 0 || first === 1 || first >= 8) && isoTracks(b)) return isoMedia(b, declaredType, true);
  return null;
}

/** MP3: an ID3v2 tag, or a bare MPEG audio frame sync with a valid (non-reserved) layer. */
function sniffMp3(b: Uint8Array): SniffedFile | null {
  if (b.length >= 3 && startsWith(b, [0x49, 0x44, 0x33])) return fixed('audio/mpeg');
  if (b.length >= 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x06) !== 0) return fixed('audio/mpeg');
  return null;
}

/** Formats identified by their leading bytes alone. */
const FIXED_SIGNATURES: [number[], EvidenceMimeType][] = [
  [[0xff, 0xd8, 0xff], 'image/jpeg'],
  [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/png'],
  [[0x25, 0x50, 0x44, 0x46, 0x2d], 'application/pdf'],
];

export function sniffEvidenceFile(b: Uint8Array, declaredType?: string): SniffedFile | null {
  const known = FIXED_SIGNATURES.find(([bytes]) => b.length >= bytes.length && startsWith(b, bytes));
  if (known) return fixed(known[1]);
  if (b.length >= 12 && startsWith(b, [0x52, 0x49, 0x46, 0x46])) return sniffRiff(b);
  if (b.length >= 4 && startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) return sniffEbml(b, declaredType);
  if (b.length >= 12 && startsWith(b, [0x66, 0x74, 0x79, 0x70], 4)) return sniffFtyp(b, declaredType);
  if (b.length >= 8 && QUICKTIME_LEADING_ATOMS.has(ascii(b, 4, 8))) return sniffBareQuickTime(b, declaredType);
  // After the container checks, so an input they would reject is never reclassified as Ogg.
  if (b.length >= 4 && startsWith(b, [0x4f, 0x67, 0x67, 0x53])) return fixed('audio/ogg'); // "OggS"
  return sniffMp3(b);
}

/** Containers that can hold sound or picture: the declared audio/video half is only a label. */
const SAME_CONTAINER: EvidenceMimeType[][] = [
  ['audio/webm', 'video/webm'],
  ['audio/mp4', 'video/mp4'],
];

/**
 * Whether a normalized declared type agrees with the sniffed one. A declared audio/video type in the same
 * container (WebM, MP4/M4A) is accepted: multipart parsers and browsers relabel these (a recorded
 * `audio/webm` can arrive as `video/webm`), and the tracks already decided the stored type and its size cap.
 */
export function declaredTypeMatches(declared: EvidenceMimeType | null, sniffed: EvidenceMimeType): boolean {
  if (declared === sniffed) return true;
  if (!declared) return false;
  return SAME_CONTAINER.some((pair) => pair.includes(declared) && pair.includes(sniffed));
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
