/**
 * Lossless metadata stripping for evidence images (JPEG / PNG / WebP). No decoding or re-encoding:
 * pixel data is never touched, so files cannot be visually corrupted. Provider- and library-independent.
 *
 * Removed: EXIF (incl. GPS), XMP, IPTC/Photoshop, ICC-less comment segments, PNG text/time/EXIF chunks.
 * Kept: everything needed to render (ICC colour profile; for JPEG a minimal EXIF holding only the
 * orientation tag, so rotated phone photos still display upright; see docs/security.md).
 *
 * If the structure is malformed or ambiguous the original bytes are returned with `sanitized: false`
 * and a reason, never a partially processed file. PDF metadata is NOT rewritten (documented limitation).
 */
export type SanitizeResult =
  | { sanitized: true; data: Uint8Array; removedBytes: number }
  | { sanitized: false; data: Uint8Array; reason: string };

const unchanged = (data: Uint8Array, reason: string): SanitizeResult => ({ sanitized: false, data, reason });

export function sanitizeImageMetadata(mimeType: string, data: Uint8Array): SanitizeResult {
  try {
    if (mimeType === 'image/jpeg') return sanitizeJpeg(data);
    if (mimeType === 'image/png') return sanitizePng(data);
    if (mimeType === 'image/webp') return sanitizeWebp(data);
  } catch {
    return unchanged(data, 'malformed structure');
  }
  return unchanged(data, 'not an image type handled by the sanitizer');
}

function finish(original: Uint8Array, parts: Uint8Array[]): SanitizeResult {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return { sanitized: true, data: out, removedBytes: original.length - total };
}

// ---------- JPEG ----------
// Drop APP1 (EXIF/XMP), APP12/13 (Ducky/Photoshop IPTC), APP14 (Adobe), COM. Keep APP0 (JFIF), APP2 (ICC), others.
const JPEG_STRIP = new Set([0xe1, 0xec, 0xed, 0xee, 0xfe]);

const isStandaloneMarker = (m: number): boolean => m === 0x01 || (m >= 0xd0 && m <= 0xd7);

/** Reads the marker at `i`, skipping fill bytes; null when `i` is not a marker prefix. */
function readJpegMarker(b: Uint8Array, i: number): { i: number; m: number } | null {
  if (b[i] !== 0xff) return null;
  let pos = i;
  let m = b[pos + 1]!;
  while (m === 0xff) { pos += 1; m = b[pos + 1]!; }
  return { i: pos, m };
}

function jpegSegmentEnd(b: Uint8Array, i: number): { end: number } | { reason: string } {
  if (i + 4 > b.length) return { reason: 'truncated segment' };
  const len = (b[i + 2]! << 8) | b[i + 3]!;
  if (len < 2 || i + 2 + len > b.length) return { reason: 'bad segment length' };
  return { end: i + 2 + len };
}

/** The bytes to keep for a segment: itself, a minimal orientation-only EXIF, or null to drop it. */
function jpegSegmentToKeep(b: Uint8Array, i: number, end: number, m: number, orientationKept: boolean): Uint8Array | null {
  if (!JPEG_STRIP.has(m)) return b.subarray(i, end);
  if (m !== 0xe1 || orientationKept) return null;
  return orientationOnlyExif(b.subarray(i + 4, end));
}

function sanitizeJpeg(b: Uint8Array): SanitizeResult {
  if (b[0] !== 0xff || b[1] !== 0xd8) return unchanged(b, 'missing SOI');
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientationKept = false;
  let i = 2;
  while (i < b.length) {
    const marker = readJpegMarker(b, i);
    if (!marker) return unchanged(b, 'bad marker');
    i = marker.i;
    const m = marker.m;
    // EOI or SOS: entropy data and the rest are copied verbatim
    if (m === 0xd9 || m === 0xda) { parts.push(b.subarray(i)); return finish(b, parts); }
    if (isStandaloneMarker(m)) { parts.push(b.subarray(i, i + 2)); i += 2; continue; }
    const seg = jpegSegmentEnd(b, i);
    if ('reason' in seg) return unchanged(b, seg.reason);
    const kept = jpegSegmentToKeep(b, i, seg.end, m, orientationKept);
    if (kept) {
      parts.push(kept);
      if (m === 0xe1) orientationKept = true;
    }
    i = seg.end;
  }
  return unchanged(b, 'no SOS marker');
}

const EXIF_HDR = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"

type TiffReader = { le: boolean; u16: (o: number) => number; u32: (o: number) => number };

function tiffReader(t: Uint8Array): TiffReader | null {
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return null;
  const u16 = (o: number) => (le ? t[o]! | (t[o + 1]! << 8) : (t[o]! << 8) | t[o + 1]!);
  const u32 = (o: number) => (le ? (t[o]! | (t[o + 1]! << 8) | (t[o + 2]! << 16) | (t[o + 3]! << 24)) >>> 0 : ((t[o]! << 24) | (t[o + 1]! << 16) | (t[o + 2]! << 8) | t[o + 3]!) >>> 0);
  return { le, u16, u32 };
}

/** Orientation (2..8) from the first IFD, or null when absent, 1 or malformed. */
function findOrientation(t: Uint8Array, r: TiffReader): number | null {
  if (r.u16(2) !== 42) return null;
  const ifd = r.u32(4);
  if (ifd + 2 > t.length) return null;
  const count = r.u16(ifd);
  for (let n = 0; n < count; n++) {
    const e = ifd + 2 + n * 12;
    if (e + 12 > t.length) return null;
    if (r.u16(e) === 0x0112 && r.u16(e + 2) === 3) {
      const orientation = r.u16(e + 8);
      return orientation < 2 || orientation > 8 ? null : orientation;
    }
  }
  return null;
}

/** Minimal TIFF (header + one IFD entry for Orientation + next-IFD offset 0) wrapped in an APP1 segment. */
function buildOrientationSegment(orientation: number, order: 'LE' | 'BE'): Uint8Array {
  const le = order === 'LE';
  const tiff = new Uint8Array(8 + 2 + 12 + 4);
  const w16 = (o: number, v: number) => { if (le) { tiff[o] = v & 0xff; tiff[o + 1] = v >> 8; } else { tiff[o] = v >> 8; tiff[o + 1] = v & 0xff; } };
  tiff.set(le ? [0x49, 0x49] : [0x4d, 0x4d], 0);
  w16(2, 42);
  if (le) tiff[4] = 8; else tiff[7] = 8;
  w16(8, 1);
  w16(10, 0x0112); w16(12, 3);
  if (le) tiff[14] = 1; else tiff[17] = 1;
  w16(18, orientation);
  const seg = new Uint8Array(4 + 6 + tiff.length);
  seg[0] = 0xff; seg[1] = 0xe1;
  const len = 2 + 6 + tiff.length;
  seg[2] = len >> 8; seg[3] = len & 0xff;
  seg.set(EXIF_HDR, 4);
  seg.set(tiff, 10);
  return seg;
}

/** Build an APP1 segment whose EXIF holds only Orientation (when present and not 1); null otherwise. */
function orientationOnlyExif(payload: Uint8Array): Uint8Array | null {
  if (payload.length < 6 + 8 || !EXIF_HDR.every((v, k) => payload[k] === v)) return null;
  const t = payload.subarray(6);
  const reader = tiffReader(t);
  if (!reader) return null;
  const orientation = findOrientation(t, reader);
  if (orientation === null) return null;
  const endian = reader.le ? 'LE' : 'BE';
  return buildOrientationSegment(orientation, endian);
}
// ---------- PNG ----------
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
function sanitizePng(b: Uint8Array): SanitizeResult {
  if (!PNG_SIG.every((v, k) => b[k] === v)) return unchanged(b, 'missing signature');
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  let sawEnd = false;
  while (i + 12 <= b.length) {
    const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
    const end = i + 12 + len;
    if (end > b.length) return unchanged(b, 'bad chunk length');
    if (!PNG_DROP.has(type)) parts.push(b.subarray(i, end));
    i = end;
    if (type === 'IEND') { sawEnd = true; break; }
  }
  if (!sawEnd) return unchanged(b, 'missing IEND');
  return finish(b, parts);
}

// ---------- WebP (RIFF) ----------
// Drop EXIF and XMP chunks and clear their flags in VP8X; fix the RIFF size. Chunk order is preserved.
function sanitizeWebp(b: Uint8Array): SanitizeResult {
  const tag = (o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
  if (b.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return unchanged(b, 'not RIFF/WEBP');
  const riffSize = (b[4]! | (b[5]! << 8) | (b[6]! << 16) | (b[7]! << 24)) >>> 0;
  if (riffSize + 8 > b.length) return unchanged(b, 'truncated RIFF');
  const limit = riffSize + 8;
  const kept: Uint8Array[] = [];
  let i = 12;
  let dropped = false;
  while (i + 8 <= limit) {
    const type = tag(i);
    const len = (b[i + 4]! | (b[i + 5]! << 8) | (b[i + 6]! << 16) | (b[i + 7]! << 24)) >>> 0;
    const end = i + 8 + len + (len & 1); // chunks are padded to even size
    if (end > limit) return unchanged(b, 'bad chunk length');
    if (type === 'EXIF' || type === 'XMP ') dropped = true;
    else if (type === 'VP8X') {
      const chunk = b.slice(i, end);
      chunk[8] = chunk[8]! & ~0x08 & ~0x04; // clear only the EXIF (0x08) and XMP (0x04) flags; ICC/alpha/animation stay
      kept.push(chunk);
    } else kept.push(b.subarray(i, end));
    i = end;
  }
  if (i !== limit) return unchanged(b, 'trailing bytes in RIFF');
  if (!dropped) return unchanged(b, 'no metadata present');
  const body = kept.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(12 + body);
  out.set(b.subarray(0, 12), 0);
  const size = 4 + body;
  out[4] = size & 0xff; out[5] = (size >> 8) & 0xff; out[6] = (size >> 16) & 0xff; out[7] = (size >>> 24) & 0xff;
  let o = 12;
  for (const p of kept) { out.set(p, o); o += p.length; }
  return { sanitized: true, data: out, removedBytes: b.length - out.length };
}
