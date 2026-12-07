import { afterEach, describe, expect, it, vi } from 'vitest';
import { S3Storage, StorageError, newReportStorageKey } from '../../src/storage';
import { MULTIPART_PART_BYTES, MULTIPART_THRESHOLD_BYTES } from '../../src/storage/s3';

const cfg = { endpoint: 'http://s3.test', region: 'us-east-1', bucket: 'b', accessKey: 'k', secretKey: 's', forcePathStyle: true };

/** Minimal in-memory S3: HEAD/PUT/POST/DELETE with multipart semantics. */
function fakeS3(opts: { failPart?: number; failComplete?: boolean } = {}) {
  const calls: string[] = [];
  const parts = new Map<number, number>();
  let objectSize: number | null = null;
  const fetchMock = vi.fn(async (url: URL, init: RequestInit) => {
    const q = url.searchParams;
    const method = init.method!;
    calls.push(`${method} ${[...q.keys()].join(',')}`);
    const bodyLen = (init.body as Uint8Array | undefined)?.byteLength ?? 0;
    if (method === 'HEAD') return new Response(null, { status: objectSize === null ? 404 : 200, headers: { 'content-length': String(objectSize ?? 0) } });
    if (method === 'POST' && q.has('uploads')) return new Response('<InitiateMultipartUploadResult><UploadId>U1</UploadId></InitiateMultipartUploadResult>');
    if (method === 'PUT' && q.has('partNumber')) {
      const n = Number(q.get('partNumber'));
      if (opts.failPart === n) return new Response('boom', { status: 500 });
      parts.set(n, bodyLen);
      return new Response(null, { status: 200, headers: { etag: `"e${n}"` } });
    }
    if (method === 'POST' && q.has('uploadId')) {
      if (opts.failComplete) return new Response('<Error><Code>InternalError</Code></Error>', { status: 200 });
      objectSize = [...parts.values()].reduce((a, b) => a + b, 0);
      return new Response('<CompleteMultipartUploadResult/>');
    }
    if (method === 'DELETE' && q.has('uploadId')) { parts.clear(); return new Response(null, { status: 204 }); }
    if (method === 'PUT') { objectSize = bodyLen; return new Response(null, { status: 200 }); }
    return new Response(null, { status: 500 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, size: () => objectSize };
}

afterEach(() => vi.unstubAllGlobals());

describe('S3 multipart upload', () => {
  const big = () => new Uint8Array(MULTIPART_PART_BYTES * 2 + 123);

  it('uploads objects over the threshold in parts and completes them', async () => {
    const s3 = fakeS3();
    await new S3Storage(cfg, 'reports').put(newReportStorageKey(), big());
    expect(s3.calls.filter((c) => c.startsWith('PUT partNumber'))).toHaveLength(3);
    expect(s3.calls).toContain('POST uploadId');
    expect(s3.size()).toBe(big().byteLength);
  });

  it('keeps small objects on the single PUT path', async () => {
    const s3 = fakeS3();
    await new S3Storage(cfg, 'reports').put(newReportStorageKey(), new Uint8Array(MULTIPART_THRESHOLD_BYTES));
    expect(s3.calls.some((c) => c.includes('uploads'))).toBe(false);
  });

  it('aborts the upload when a part fails', async () => {
    const s3 = fakeS3({ failPart: 2 });
    await expect(new S3Storage(cfg, 'reports').put(newReportStorageKey(), big())).rejects.toBeInstanceOf(StorageError);
    expect(s3.calls).toContain('DELETE uploadId');
    expect(s3.size()).toBeNull();
  });

  it('aborts when completion returns an error body with HTTP 200', async () => {
    const s3 = fakeS3({ failComplete: true });
    await expect(new S3Storage(cfg, 'reports').put(newReportStorageKey(), big())).rejects.toBeInstanceOf(StorageError);
    expect(s3.calls).toContain('DELETE uploadId');
  });
});

describe('S3 listing', () => {
  it('follows continuation tokens across pages in order', async () => {
    const k1 = newReportStorageKey();
    const k2 = newReportStorageKey();
    const page = (key: string, next?: string) =>
      `<ListBucketResult><IsTruncated>${next ? 'true' : 'false'}</IsTruncated>` +
      `<Contents><Key>${key}</Key><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents>` +
      (next ? `<NextContinuationToken>${next}</NextContinuationToken>` : '') +
      '</ListBucketResult>';
    const tokens: (string | null)[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
      const token = url.searchParams.get('continuation-token');
      tokens.push(token);
      return new Response(token === 'T1' ? page(k2) : page(k1, 'T1'), { status: 200 });
    }));
    const keys: string[] = [];
    for await (const { key } of new S3Storage(cfg, 'reports').listWithAge()) keys.push(key);
    expect(keys).toEqual([k1, k2]);
    expect(tokens).toEqual([null, 'T1']);
  });
});
