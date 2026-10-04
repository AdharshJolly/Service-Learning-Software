/**
 * Server-side classification of uploaded evidence from its *bytes*. The client-declared MIME type and
 * file name are never trusted as the security boundary; they are only compared against what we detect.
 */
export type SniffedFile = { mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; type: 'PHOTO' | 'DOCUMENT' };

const startsWith = (b: Uint8Array, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);

export function sniffEvidenceFile(b: Uint8Array): SniffedFile | null {
  if (b.length >= 3 && startsWith(b, [0xff, 0xd8, 0xff])) return { mimeType: 'image/jpeg', type: 'PHOTO' };
  if (b.length >= 8 && startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mimeType: 'image/png', type: 'PHOTO' };
  // WEBP: "RIFF" <size> "WEBP"
  if (b.length >= 12 && startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8)) return { mimeType: 'image/webp', type: 'PHOTO' };
  if (b.length >= 5 && startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { mimeType: 'application/pdf', type: 'DOCUMENT' };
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
