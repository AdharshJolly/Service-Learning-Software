import { describe, it, expect, afterAll } from 'vitest';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canRecordFieldWork, canWriteCommunity } from '../../src/domain/field-work';
import { sniffEvidenceFile, safeDisplayFileName } from '../../src/domain/evidence-files';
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
  it('rejects everything else, including RIFF that is not WEBP, truncated headers, empty input, SVG/HTML/scripts/executables', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(sniffEvidenceFile(b(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45))).toBeNull(); // WAVE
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
