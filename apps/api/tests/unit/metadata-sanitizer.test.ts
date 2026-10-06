import { describe, expect, it } from 'vitest';
import { sanitizeImageMetadata } from '../../src/domain/metadata-sanitizer';
import { sniffEvidenceFile } from '../../src/domain/evidence-files';

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const cat = (...parts: number[][]) => Uint8Array.from(parts.flat());
const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(Buffer.from(s, 'latin1'));

// ---- JPEG fixtures ----
const seg = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
/** Little-endian EXIF: IFD0 with Orientation=6 and a fake GPS/Make string stored after the IFD. */
function exifPayload(orientation: number) {
  const secret = ascii('SECRET-GPS-48.8584N');
  const ifd = [2, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0x0f, 0x01, 2, 0, secret.length, 0, 0, 0, 0x26, 0, 0, 0, 0, 0, 0, 0];
  return [...ascii('Exif'), 0, 0, 0x49, 0x49, 42, 0, 8, 0, 0, 0, ...ifd, ...secret];
}
const SOS_AND_DATA = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9];
const jfif = seg(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const icc = seg(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1, 9, 9, 9]);
const jpeg = (...mid: number[][]) => cat([0xff, 0xd8], jfif, ...mid, SOS_AND_DATA);

describe('JPEG', () => {
  it('removes EXIF/XMP/comment/Photoshop segments and keeps JFIF, ICC and scan data byte-for-byte', () => {
    const input = jpeg(
      seg(0xe1, exifPayload(1)),
      seg(0xe1, [...ascii('http://ns.adobe.com/xap/1.0/'), 0, ...ascii('<x:xmpmeta SECRET-XMP/>')]),
      seg(0xed, [...ascii('Photoshop 3.0'), 0, ...ascii('SECRET-IPTC')]),
      seg(0xfe, ascii('SECRET-COMMENT')),
      icc,
    );
    const r = sanitizeImageMetadata('image/jpeg', input);
    expect(r.sanitized).toBe(true);
    if (!r.sanitized) return;
    for (const s of ['SECRET-GPS', 'SECRET-XMP', 'SECRET-IPTC', 'SECRET-COMMENT', 'Exif']) expect(has(r.data, s)).toBe(false);
    expect(Buffer.from(r.data).equals(Buffer.from(cat([0xff, 0xd8], jfif, icc, SOS_AND_DATA)))).toBe(true);
    expect(r.removedBytes).toBe(input.length - r.data.length);
    expect(sniffEvidenceFile(r.data)?.mimeType).toBe('image/jpeg');
  });

  it('preserves only the orientation (and no other EXIF) when the photo is rotated', () => {
    const r = sanitizeImageMetadata('image/jpeg', jpeg(seg(0xe1, exifPayload(6))));
    expect(r.sanitized).toBe(true);
    if (!r.sanitized) return;
    expect(has(r.data, 'SECRET-GPS')).toBe(false);
    const buf = Buffer.from(r.data);
    const at = buf.indexOf(Buffer.from('Exif\0\0', 'latin1'));
    expect(at).toBeGreaterThan(0);
    const tiff = buf.subarray(at + 6);
    expect(tiff.subarray(0, 4)).toEqual(Buffer.from([0x49, 0x49, 42, 0]));
    expect(tiff.readUInt16LE(8)).toBe(1); // exactly one IFD entry
    expect(tiff.readUInt16LE(10)).toBe(0x0112);
    expect(tiff.readUInt16LE(18)).toBe(6);
    // segment length field is consistent so decoders can walk past it
    expect(buf.readUInt16BE(at - 2)).toBe(2 + 6 + 26);
  });

  it('is a no-op size-wise on a clean file and never throws on garbage', () => {
    const clean = jpeg();
    const r = sanitizeImageMetadata('image/jpeg', clean);
    expect(Buffer.from(r.data).equals(Buffer.from(clean))).toBe(true);
    for (const bad of [cat([0xff, 0xd8]), cat([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]), cat([0x00, 0x01]), cat([0xff, 0xd8, 0x12])]) {
      const out = sanitizeImageMetadata('image/jpeg', bad);
      expect(out.sanitized).toBe(false);
      expect(Buffer.from(out.data).equals(Buffer.from(bad))).toBe(true);
    }
  });
});

// ---- PNG fixtures ----
const chunk = (type: string, data: number[]) => [(data.length >>> 24) & 255, (data.length >> 16) & 255, (data.length >> 8) & 255, data.length & 255, ...ascii(type), ...data, 0xde, 0xad, 0xbe, 0xef];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('PNG', () => {
  const ihdr = chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const idat = chunk('IDAT', [1, 2, 3, 4]);
  const iend = chunk('IEND', []);

  it('drops text, time and exif chunks but keeps critical and colour chunks untouched', () => {
    const iccp = chunk('iCCP', [1, 2, 3]);
    const input = cat(PNG_SIG, ihdr, chunk('tEXt', [...ascii('Author'), 0, ...ascii('SECRET-AUTHOR')]), iccp, chunk('eXIf', ascii('SECRET-EXIF')), chunk('tIME', [0, 0, 1, 1, 1, 1, 1]), idat, chunk('iTXt', ascii('SECRET-ITXT')), iend);
    const r = sanitizeImageMetadata('image/png', input);
    expect(r.sanitized).toBe(true);
    if (!r.sanitized) return;
    expect(Buffer.from(r.data).equals(Buffer.from(cat(PNG_SIG, ihdr, iccp, idat, iend)))).toBe(true);
    expect(has(r.data, 'SECRET')).toBe(false);
  });

  it('refuses malformed PNGs without modifying them', () => {
    for (const bad of [cat(PNG_SIG, ihdr, idat), cat(PNG_SIG, [0, 0, 0xff, 0xff, ...ascii('tEXt')]), cat([1, 2, 3])]) {
      const r = sanitizeImageMetadata('image/png', bad);
      expect(r.sanitized).toBe(false);
      expect(Buffer.from(r.data).equals(Buffer.from(bad))).toBe(true);
    }
  });
});

// ---- WebP fixtures ----
const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const riffChunk = (tag: string, data: number[]) => [...ascii(tag), ...le32(data.length), ...data, ...(data.length & 1 ? [0] : [])];
const webp = (...chunks: number[][]) => {
  const body = chunks.flat();
  return cat(ascii('RIFF'), le32(4 + body.length), ascii('WEBP'), body);
};

describe('WebP', () => {
  const vp8x = (flags: number) => riffChunk('VP8X', [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const vp8 = riffChunk('VP8 ', [1, 2, 3, 4, 5]); // odd length exercises padding

  it('drops EXIF/XMP chunks, clears only their VP8X flags, and fixes the RIFF size', () => {
    const input = webp(vp8x(0x20 | 0x08 | 0x04), vp8, riffChunk('EXIF', ascii('SECRET-EXIF')), riffChunk('XMP ', ascii('SECRET-XMP!')));
    const r = sanitizeImageMetadata('image/webp', input);
    expect(r.sanitized).toBe(true);
    if (!r.sanitized) return;
    expect(has(r.data, 'SECRET')).toBe(false);
    expect(Buffer.from(r.data).equals(Buffer.from(webp(vp8x(0x20), vp8)))).toBe(true); // ICC flag (0x20) preserved
    expect(Buffer.from(r.data).readUInt32LE(4) + 8).toBe(r.data.length);
    expect(sniffEvidenceFile(r.data)?.mimeType).toBe('image/webp');
  });

  it('returns files without metadata, or with a broken structure, unchanged', () => {
    const clean = webp(vp8);
    expect(sanitizeImageMetadata('image/webp', clean)).toMatchObject({ sanitized: false });
    const truncated = cat(ascii('RIFF'), le32(500), ascii('WEBP'), vp8);
    const r = sanitizeImageMetadata('image/webp', truncated);
    expect(r.sanitized).toBe(false);
    expect(Buffer.from(r.data).equals(Buffer.from(truncated))).toBe(true);
  });
});

describe('other types', () => {
  it('leaves PDFs and unknown types untouched (documented limitation)', () => {
    const pdf = Uint8Array.from(ascii('%PDF-1.4 /Author (someone)'));
    const r = sanitizeImageMetadata('application/pdf', pdf);
    expect(r.sanitized).toBe(false);
    expect(r.data).toBe(pdf);
  });
});
