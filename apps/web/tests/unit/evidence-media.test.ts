import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EVIDENCE_ACCEPT_ATTRIBUTE,
  EVIDENCE_MAX_BYTES,
  EVIDENCE_MAX_BYTES_BY_KIND,
  evidenceKindOf,
  evidenceKindOfFile,
  evidenceSizeProblem,
  formatMegabytes,
  normalizeEvidenceMimeType,
} from '@/lib/api/limits';
import { formatDuration, pickRecordingType, recordingUploadType } from '@/components/field-work/media-recorder';

describe('evidence type limits', () => {
  it('strips codec parameters and maps aliases', () => {
    expect(normalizeEvidenceMimeType('video/webm;codecs=vp9,opus')).toBe('video/webm');
    expect(normalizeEvidenceMimeType(' Audio/WEBM ; codecs=opus')).toBe('audio/webm');
    expect(normalizeEvidenceMimeType('image/jpg')).toBe('image/jpeg');
    expect(normalizeEvidenceMimeType('audio/x-m4a')).toBe('audio/mp4');
    expect(normalizeEvidenceMimeType('audio/mp3')).toBe('audio/mpeg');
    expect(normalizeEvidenceMimeType('audio/x-wav')).toBe('audio/wav');
  });

  it('rejects missing and unsupported types', () => {
    expect(normalizeEvidenceMimeType(undefined)).toBeNull();
    expect(normalizeEvidenceMimeType('')).toBeNull();
    expect(normalizeEvidenceMimeType('image/gif')).toBeNull();
    expect(normalizeEvidenceMimeType('video/x-msvideo')).toBeNull();
  });

  it('classifies each type into its evidence kind', () => {
    expect(evidenceKindOf('image/png')).toBe('PHOTO');
    expect(evidenceKindOf('application/pdf')).toBe('DOCUMENT');
    expect(evidenceKindOf('video/quicktime')).toBe('VIDEO');
    expect(evidenceKindOf('audio/ogg;codecs=opus')).toBe('AUDIO');
    expect(evidenceKindOf('text/plain')).toBeNull();
  });

  it('keeps the overall cap equal to the largest per-kind cap', () => {
    expect(EVIDENCE_MAX_BYTES).toBe(Math.max(...Object.values(EVIDENCE_MAX_BYTES_BY_KIND)));
    expect(formatMegabytes(EVIDENCE_MAX_BYTES_BY_KIND.AUDIO)).toBe('15 MB');
    expect(EVIDENCE_ACCEPT_ATTRIBUTE).toContain('.mov');
    expect(EVIDENCE_ACCEPT_ATTRIBUTE).toContain('audio/wav');
  });
});

describe('evidence kind of a chosen file', () => {
  it('uses the declared type when the browser gives one', () => {
    expect(evidenceKindOfFile({ name: 'clip.bin', type: 'video/mp4' })).toBe('VIDEO');
    expect(evidenceKindOfFile({ name: 'notes.pdf', type: 'application/pdf' })).toBe('DOCUMENT');
  });

  it('falls back to the extension when the type is empty or generic', () => {
    expect(evidenceKindOfFile({ name: 'Visit.MP4', type: '' })).toBe('VIDEO');
    expect(evidenceKindOfFile({ name: 'interview.m4a', type: 'application/octet-stream' })).toBe('AUDIO');
  });

  it('leaves an unknown extension with no type to the server', () => {
    expect(evidenceKindOfFile({ name: 'recording', type: '' })).toBe('unknown');
    expect(evidenceKindOfFile({ name: 'data.xyz', type: '' })).toBe('unknown');
  });

  it('rejects an unsupported declared type', () => {
    expect(evidenceKindOfFile({ name: 'app.exe', type: 'application/x-msdownload' })).toBeNull();
  });

  it('lists file extensions in the accept attribute', () => {
    expect(EVIDENCE_ACCEPT_ATTRIBUTE).toContain('.mp4');
    expect(EVIDENCE_ACCEPT_ATTRIBUTE).toContain('.m4a');
    expect(EVIDENCE_ACCEPT_ATTRIBUTE).toContain('video/mp4');
  });
});

describe('media recorder helpers', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('formats durations as m:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(600)).toBe('10:00');
  });

  it('labels recordings with an uploadable audio type', () => {
    expect(recordingUploadType('', 'audio/webm;codecs=opus')).toBe('audio/webm');
    expect(recordingUploadType('audio/ogg;codecs=opus', '')).toBe('audio/ogg');
    // Safari labels audio-only mp4 as video/mp4.
    expect(recordingUploadType('video/mp4', '')).toBe('audio/mp4');
    expect(recordingUploadType('video/webm', '')).toBe('audio/webm');
    // No audio counterpart to quicktime, and unknown types are refused.
    expect(recordingUploadType('video/quicktime', '')).toBeNull();
    expect(recordingUploadType('video/x-matroska', '')).toBeNull();
  });

  it('picks the first recording type the browser supports', () => {
    vi.stubGlobal('MediaRecorder', { isTypeSupported: (type: string) => type === 'audio/mp4' });
    expect(pickRecordingType()).toBe('audio/mp4');
  });

  it('returns null when recording is unavailable', () => {
    vi.stubGlobal('MediaRecorder', undefined);
    expect(pickRecordingType()).toBeNull();
    vi.stubGlobal('MediaRecorder', { isTypeSupported: () => false });
    expect(pickRecordingType()).toBeNull();
  });
});

describe('evidence size problems', () => {
  const MB = 1024 * 1024;

  it('accepts files within the per-kind cap', () => {
    expect(evidenceSizeProblem('VIDEO', 50 * MB)).toBeNull();
    expect(evidenceSizeProblem('AUDIO', 15 * MB)).toBeNull();
    expect(evidenceSizeProblem('PHOTO', 1 * MB)).toBeNull();
  });

  it('tells the user to compress a video over the limit', () => {
    const message = evidenceSizeProblem('VIDEO', 120 * MB);
    expect(message).toContain('120 MB');
    expect(message).toContain('50 MB');
    expect(message).toContain('Compress');
  });

  it('names the cap for other kinds', () => {
    expect(evidenceSizeProblem('AUDIO', 16 * MB)).toContain('Audio can be up to 15 MB');
    expect(evidenceSizeProblem('DOCUMENT', 6 * MB)).toContain('Photos and PDFs can be up to 5 MB');
  });
});
