import { describe, it, expect, afterAll } from 'vitest';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canRecordFieldWork, canWriteCommunity } from '../../src/domain/field-work';
import { sniffEvidenceFile, safeDisplayFileName, declaredTypeMatches } from '../../src/domain/evidence-files';
import { LocalDiskStorage, isSafeStorageKey, newStorageKey } from '../../src/storage';
import { PROJECT_STATUSES } from '../../src/domain/project-workflow';

describe('canRecordFieldWork', () => {
  it('is true only for IN_PROGRESS', () => {
    for (const s of PROJECT_STATUSES) expect(canRecordFieldWork(s)).toBe(s === 'IN_PROGRESS');
  });
});

describe('canWriteCommunity', () => {
  const ok = (role: 'STUDENT' | 'FACULTY' | 'ADMIN', status: (typeof PROJECT_STATUSES)[number], exists: boolean) => canWriteCommunity({ role }, status, exists).ok;
  it('students: free while PROPOSED/REJECTED; only a missing one while APPROVED/IN_PROGRESS; never when COMPLETED', () => {
    for (const exists of [true, false]) {
      expect(ok('STUDENT', 'PROPOSED', exists)).toBe(true);
      expect(ok('STUDENT', 'REJECTED', exists)).toBe(true);
      expect(ok('STUDENT', 'COMPLETED', exists)).toBe(false);
    }
    for (const s of ['APPROVED', 'IN_PROGRESS'] as const) {
      expect(ok('STUDENT', s, false)).toBe(true);
      expect(ok('STUDENT', s, true)).toBe(false);
    }
  });
  it('admins always; faculty never', () => {
    for (const s of PROJECT_STATUSES) for (const exists of [true, false]) {
      expect(ok('ADMIN', s, exists)).toBe(true);
      expect(ok('FACULTY', s, exists)).toBe(false);
    }
  });
});

describe('sniffEvidenceFile', () => {
  const b = (...n: number[]) => Uint8Array.from(n);
  it('recognises the allowed formats by magic bytes', () => {
    expect(sniffEvidenceFile(b(0xff, 0xd8, 0xff, 0xe0))).toEqual({ mimeType: 'image/jpeg', type: 'PHOTO' });
    expect(sniffEvidenceFile(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toEqual({ mimeType: 'image/png', type: 'PHOTO' });
    expect(sniffEvidenceFile(b(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))).toEqual({ mimeType: 'image/webp', type: 'PHOTO' });
    expect(sniffEvidenceFile(b(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31))).toEqual({ mimeType: 'application/pdf', type: 'DOCUMENT' });
  });
  it('recognises video and audio containers', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    const ftyp = (brand: string) => Uint8Array.from([0, 0, 0, 16, ...enc('ftyp'), ...enc(brand), 0, 0, 0, 0]);
    const ebml = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84, ...enc('webm')]);
    expect(sniffEvidenceFile(b(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45))).toEqual({ mimeType: 'audio/wav', type: 'AUDIO' });
    expect(sniffEvidenceFile(enc('OggS\0\x02'))).toEqual({ mimeType: 'audio/ogg', type: 'AUDIO' });
    // An OggS lead cannot rescue an ftyp box the container check rejects.
    expect(sniffEvidenceFile(enc('OggSftypisom\0\0\0\0'))).toBeNull();
    expect(sniffEvidenceFile(enc('ID3\x04\0'))).toEqual({ mimeType: 'audio/mpeg', type: 'AUDIO' });
    expect(sniffEvidenceFile(b(0xff, 0xfb, 0x90, 0x00))).toEqual({ mimeType: 'audio/mpeg', type: 'AUDIO' });
    expect(sniffEvidenceFile(ftyp('M4A '))).toEqual({ mimeType: 'audio/mp4', type: 'AUDIO' });
    expect(sniffEvidenceFile(ftyp('qt  '))).toEqual({ mimeType: 'video/quicktime', type: 'VIDEO' });
    expect(sniffEvidenceFile(ftyp('isom'))).toEqual({ mimeType: 'video/mp4', type: 'VIDEO' });
    expect(sniffEvidenceFile(ftyp('isom'), 'audio/mp4')).toEqual({ mimeType: 'audio/mp4', type: 'AUDIO' });
    expect(sniffEvidenceFile(ebml)).toEqual({ mimeType: 'video/webm', type: 'VIDEO' });
    expect(sniffEvidenceFile(ebml, 'audio/webm;codecs=opus')).toEqual({ mimeType: 'audio/webm', type: 'AUDIO' });
  });
  it('lets the declared type choose only within the detected container', () => {
    const ebml = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84, ...new TextEncoder().encode('webm')]);
    // A declared type from another container falls back to the container default; the service then rejects the mismatch.
    expect(sniffEvidenceFile(ebml, 'video/mp4')).toEqual({ mimeType: 'video/webm', type: 'VIDEO' });
    expect(sniffEvidenceFile(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]))).toBeNull(); // EBML without a webm/matroska DocType
  });
  it('accepts an audio/video relabel within WebM or MP4, and nothing across containers', () => {
    expect(declaredTypeMatches('video/webm', 'audio/webm')).toBe(true);
    expect(declaredTypeMatches('audio/webm', 'video/webm')).toBe(true);
    expect(declaredTypeMatches('video/mp4', 'audio/mp4')).toBe(true);
    expect(declaredTypeMatches('audio/mp4', 'audio/mp4')).toBe(true);
    expect(declaredTypeMatches('video/mp4', 'video/webm')).toBe(false);
    expect(declaredTypeMatches('audio/webm', 'audio/mp4')).toBe(false);
    expect(declaredTypeMatches('image/jpeg', 'image/png')).toBe(false);
    expect(declaredTypeMatches(null, 'audio/webm')).toBe(false);
  });
  describe('track headers decide sound versus picture', () => {
    const enc = (s: string) => [...new TextEncoder().encode(s)];
    const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
    const box = (type: string, ...payload: number[]) => [...be32(8 + payload.length), ...enc(type), ...payload];
    const hdlr = (handler: string) => box('hdlr', 0, 0, 0, 0, ...enc('mhlr'), ...enc(handler), ...new Array(12).fill(0));
    const moov = (...handlers: string[]) => box('moov', ...handlers.flatMap((h) => box('trak', ...box('mdia', ...hdlr(h)))));
    const ftypBox = (major: string) => box('ftyp', ...enc(major), 0, 0, 0, 0, ...enc(major));
    const iso = (...parts: number[][]) => Uint8Array.from(parts.flat());
    // EBML element with a one-byte size (payload < 127 bytes).
    const el = (id: number[], ...payload: number[]) => [...id, 0x80 | payload.length, ...payload];
    const webm = (...trackTypes: number[]) => Uint8Array.from([
      ...el([0x1a, 0x45, 0xdf, 0xa3], ...el([0x42, 0x82], ...enc('webm'))),
      ...el([0x18, 0x53, 0x80, 0x67], ...el([0x16, 0x54, 0xae, 0x6b], ...trackTypes.flatMap((t) => el([0xae], ...el([0x83], t))))),
    ]);

    it('reads WebM TrackType: video wins, audio-only stays audio whatever is declared', () => {
      expect(sniffEvidenceFile(webm(1, 2))).toEqual({ mimeType: 'video/webm', type: 'VIDEO' });
      expect(sniffEvidenceFile(webm(2))).toEqual({ mimeType: 'audio/webm', type: 'AUDIO' });
      expect(sniffEvidenceFile(webm(2), 'video/webm')).toEqual({ mimeType: 'audio/webm', type: 'AUDIO' });
      expect(sniffEvidenceFile(webm(1), 'audio/webm')).toEqual({ mimeType: 'video/webm', type: 'VIDEO' });
    });

    it('reads MP4 hdlr: vide means video, soun only means audio', () => {
      expect(sniffEvidenceFile(iso(ftypBox('isom'), moov('soun', 'vide')))).toEqual({ mimeType: 'video/mp4', type: 'VIDEO' });
      expect(sniffEvidenceFile(iso(ftypBox('isom'), moov('soun')), 'video/mp4')).toEqual({ mimeType: 'audio/mp4', type: 'AUDIO' });
      expect(sniffEvidenceFile(iso(ftypBox('isom'), moov('vide')), 'video/quicktime')).toEqual({ mimeType: 'video/quicktime', type: 'VIDEO' });
    });

    it('rejects AVIF/HEIC images and an ftyp size that does not fit', () => {
      expect(sniffEvidenceFile(iso(ftypBox('avif')))).toBeNull();
      expect(sniffEvidenceFile(iso(ftypBox('heic')))).toBeNull();
      expect(sniffEvidenceFile(iso(ftypBox('isom')).map((v, i) => (i === 3 ? 0xf0 : v)))).toBeNull(); // size past the end
      expect(sniffEvidenceFile(iso(ftypBox('isom')).map((v, i) => (i === 3 ? 18 : v)))).toBeNull(); // not a multiple of 4
      expect(sniffEvidenceFile(iso(ftypBox('abcd')))).toBeNull(); // no media brand
    });

    it('accepts QuickTime without ftyp only when a movie header is present', () => {
      expect(sniffEvidenceFile(iso(moov('vide')))).toEqual({ mimeType: 'video/quicktime', type: 'VIDEO' });
      expect(sniffEvidenceFile(iso(box('mdat', 1, 2, 3, 4), moov('vide')))).toEqual({ mimeType: 'video/quicktime', type: 'VIDEO' });
      expect(sniffEvidenceFile(iso(box('free', ...enc('<script>alert(1)</script>'))))).toBeNull();
      expect(sniffEvidenceFile(iso([0, 0, 0, 4], enc('free')))).toBeNull(); // impossible first size
    });
  });

  it('rejects everything else, including RIFF that is not WEBP or WAVE, truncated headers, empty input, SVG/HTML/scripts/executables', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(sniffEvidenceFile(b(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x41, 0x56, 0x49, 0x20))).toBeNull(); // RIFF AVI
    expect(sniffEvidenceFile(b(0x89, 0x50, 0x4e, 0x47))).toBeNull();
    expect(sniffEvidenceFile(b())).toBeNull();
    expect(sniffEvidenceFile(enc('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffEvidenceFile(enc('<html></html>'))).toBeNull();
    expect(sniffEvidenceFile(enc('#!/bin/sh\nrm -rf /'))).toBeNull();
    expect(sniffEvidenceFile(b(0x4d, 0x5a, 0x90, 0x00))).toBeNull(); // MZ executable
    expect(sniffEvidenceFile(b(0x50, 0x4b, 0x03, 0x04))).toBeNull(); // zip/docx/jar
  });
});

describe('safeDisplayFileName', () => {
  it.each([
    ['photo.png', 'photo.png'],
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\x\\evil.pdf', 'evil.pdf'],
    ['a/b/c.jpg', 'c.jpg'],
    ['.htaccess', 'htaccess'],
    ['we"ird<>|:*?.png', 'weird.png'],
    ['new\nline\u0000.png', 'newline.png'],
    ['', 'file'],
    ['///', 'file'],
    ['...', 'file'],
  ])('%j -> %j', (input, expected) => {
    expect(safeDisplayFileName(input)).toBe(expected);
  });
  it('caps the length', () => {
    expect(safeDisplayFileName('x'.repeat(500) + '.png').length).toBeLessThanOrEqual(200);
  });
});

describe('storage keys and LocalDiskStorage', () => {
  let root: string | undefined;
  afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

  it('generated keys are safe; anything else is not', () => {
    expect(isSafeStorageKey(newStorageKey())).toBe(true);
    for (const bad of ['', '../x', 'evidence/../../x', '/etc/passwd', 'evidence/abc', 'evidence/00000000-0000-4000-8000-000000000000/../x', 'evidence/00000000-0000-4000-8000-000000000000.png', 'C:\\x', 'evidence\\00000000-0000-4000-8000-000000000000', 'evidence/00000000-0000-4000-8000-000000000000\n']) {
      expect(isSafeStorageKey(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('stores, reads, deletes (idempotently), never overwrites, and refuses unsafe keys on every operation', async () => {
    root = await mkdtemp(join(tmpdir(), 'sl-storage-unit-'));
    const storage = new LocalDiskStorage(root);
    const key = newStorageKey();
    expect(await storage.get(key)).toBeNull();
    await storage.put(key, Uint8Array.from([1, 2, 3]));
    expect(Array.from((await storage.get(key))!)).toEqual([1, 2, 3]);
    await expect(storage.put(key, Uint8Array.from([9]))).rejects.toThrow(); // no overwrite
    expect(Array.from((await storage.get(key))!)).toEqual([1, 2, 3]);
    await storage.delete(key);
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();

    for (const bad of ['../outside', 'evidence/../../outside', '/abs/path', 'evidence/not-a-uuid']) {
      await expect(storage.put(bad, Uint8Array.from([1]))).rejects.toThrow('Unsafe storage key');
      await expect(storage.get(bad)).rejects.toThrow('Unsafe storage key');
      await expect(storage.delete(bad)).rejects.toThrow('Unsafe storage key');
    }
    expect(await readdir(join(root, '..')).then((l) => l.includes('outside'))).toBe(false);
  });
});
