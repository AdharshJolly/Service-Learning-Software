import { createHash, createHmac } from 'node:crypto';
import type { S3Config } from '../config';
import { compareCodePoint } from '../domain/compare';
import { StorageError } from './errors';
import { assertKey, isSafeStorageKey } from './keys';
import type { ManagedArtifactStorage, PutOptions, StorageNamespace } from './types';

const sha256Hex = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const hmac = (key: Uint8Array | string, data: string) => createHmac('sha256', key).update(data).digest();

/** RFC 3986 encoding as AWS SigV4 requires (everything except unreserved characters). */
const encodeRfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const REQUEST_TIMEOUT_MS = 30_000;
const BODY_REQUEST_TIMEOUT_MS = 120_000;
/** Objects larger than this are uploaded in parts (S3 minimum part size is 5 MiB; 8 MiB keeps requests short and retries cheap). */
export const MULTIPART_THRESHOLD_BYTES = 8 * 1024 * 1024;
export const MULTIPART_PART_BYTES = 8 * 1024 * 1024;

interface S3Response { status: number; headers: Headers; body: Uint8Array }

/**
 * S3-compatible object storage (MinIO locally; any S3 API in principle) over plain `fetch` with AWS
 * Signature V4. No cloud SDK is required, which keeps the install light and the adapter provider-neutral.
 * Objects are private (no ACLs, no presigned URLs): bytes always flow through the API's authorization.
 *
 * Write-once: put() issues HEAD then PUT. Keys are random UUIDs so a collision race is not a practical
 * concern; the payload hash is signed (x-amz-content-sha256), so the server rejects corrupted bodies.
 */
/** Parses one ListObjectsV2 XML page. Unsafe keys are skipped; an unknown age counts as "just now" so cleanup never deletes a blob it cannot date. */
function parseListPage(xml: string): { items: { key: string; lastModified: Date }[]; next: string | undefined } {
  const items: { key: string; lastModified: Date }[] = [];
  for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const key = /<Key>([^<]*)<\/Key>/.exec(m[1]!)?.[1];
    if (!key || !isSafeStorageKey(key)) continue;
    const modified = /<LastModified>([^<]*)<\/LastModified>/.exec(m[1]!)?.[1];
    items.push({ key, lastModified: modified ? new Date(modified) : new Date() });
  }
  const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  return { items, next: truncated ? /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] : undefined };
}
export class S3Storage implements ManagedArtifactStorage {
  readonly provider = 's3' as const;

  constructor(
    private readonly cfg: S3Config,
    readonly namespace: StorageNamespace | null = null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ---- SigV4 plumbing ----

  private target(key: string | null, query: Record<string, string> = {}): { url: URL; canonicalPath: string; host: string } {
    const endpoint = new URL(this.cfg.endpoint);
    let host = endpoint.host;
    let path = '/';
    if (this.cfg.forcePathStyle) {
      path = key === null ? `/${this.cfg.bucket}` : `/${this.cfg.bucket}/${key}`;
    } else {
      host = `${this.cfg.bucket}.${endpoint.host}`;
      path = key === null ? '/' : `/${key}`;
    }
    const canonicalPath = path.split('/').map(encodeRfc3986).join('/');
    const canonicalQuery = Object.keys(query).sort(compareCodePoint).map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(query[k]!)}`).join('&');
    const url = new URL(`${endpoint.protocol}//${host}${canonicalPath}${canonicalQuery ? `?${canonicalQuery}` : ''}`);
    return { url, canonicalPath, host };
  }

  private async send(method: string, key: string | null, opts: { body?: Uint8Array; query?: Record<string, string>; payloadHash?: string } = {}): Promise<S3Response> {
    const { url, canonicalPath, host } = this.target(key, opts.query);
    const body = opts.body;
    const payloadHash = opts.payloadHash ?? (body ? sha256Hex(body) : sha256Hex(''));
    const d = this.now().toISOString().replace(/[:-]|\.\d{3}/g, ''); // YYYYMMDDTHHMMSSZ
    const date = d.slice(0, 8);
    const headers: Record<string, string> = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': d };
    const signedHeaders = Object.keys(headers).sort(compareCodePoint).join(';');
    const canonicalHeaders = Object.keys(headers).sort(compareCodePoint).map((h) => `${h}:${headers[h]}\n`).join('');
    const canonicalRequest = [method, canonicalPath, url.search.slice(1), canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const scope = `${date}/${this.cfg.region}/s3/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', d, scope, sha256Hex(canonicalRequest)].join('\n');
    const signingKey = hmac(hmac(hmac(hmac(`AWS4${this.cfg.secretKey}`, date), this.cfg.region), 's3'), 'aws4_request');
    const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    delete headers.host; // fetch sets Host from the URL

    try {
      const res = await fetch(url, { method, headers, body: body as RequestInit["body"], signal: AbortSignal.timeout(body ? BODY_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS) });
      return { status: res.status, headers: res.headers, body: new Uint8Array(await res.arrayBuffer()) };
    } catch (err) {
      throw new StorageError('UNAVAILABLE', 'Object storage is unreachable', { cause: err });
    }
  }

  /** Any status we did not explicitly handle is an availability problem (auth, 5xx, misconfiguration); detail stays out of the message. */
  private unexpected(status: number, op: string): StorageError {
    return new StorageError('UNAVAILABLE', `Object storage ${op} failed (HTTP ${status})`);
  }

  // ---- ArtifactStorage ----

  async put(key: string, data: Uint8Array, options: PutOptions = {}): Promise<void> {
    assertKey(key, this.namespace);
    const actual = sha256Hex(data);
    if (options.expectedSha256 !== undefined && actual !== options.expectedSha256.toLowerCase()) {
      throw new StorageError('INTEGRITY', 'Content hash does not match the expected SHA-256');
    }
    if (await this.exists(key)) throw new StorageError('ALREADY_EXISTS', 'Object already exists');
    if (data.byteLength > MULTIPART_THRESHOLD_BYTES) return this.putMultipart(key, data);
    const res = await this.send('PUT', key, { body: data, payloadHash: actual });
    if (res.status === 400 && /XAmzContentSHA256Mismatch|BadDigest/.test(new TextDecoder().decode(res.body))) {
      throw new StorageError('INTEGRITY', 'Object storage rejected the content hash');
    }
    if (res.status !== 200) throw this.unexpected(res.status, 'write');
  }

  /**
   * Multipart upload for large objects. Each part is signed with its own SHA-256, so the server rejects a corrupted part;
   * the whole-object hash was already checked by put(). Any failure aborts the upload so no parts are left billed or orphaned.
   */
  private async putMultipart(key: string, data: Uint8Array): Promise<void> {
    const init = await this.send('POST', key, { query: { uploads: '' } });
    if (init.status !== 200) throw this.unexpected(init.status, 'multipart start');
    const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(new TextDecoder().decode(init.body))?.[1];
    if (!uploadId) throw new StorageError('UNAVAILABLE', 'Object storage returned no multipart upload id');
    try {
      const etags: string[] = [];
      for (let offset = 0, n = 1; offset < data.byteLength; offset += MULTIPART_PART_BYTES, n++) {
        const part = data.subarray(offset, Math.min(offset + MULTIPART_PART_BYTES, data.byteLength));
        const res = await this.send('PUT', key, { body: part, payloadHash: sha256Hex(part), query: { partNumber: String(n), uploadId } });
        if (res.status === 400 && /XAmzContentSHA256Mismatch|BadDigest/.test(new TextDecoder().decode(res.body))) {
          throw new StorageError('INTEGRITY', 'Object storage rejected a part hash');
        }
        const etag = res.headers.get('etag');
        if (res.status !== 200 || !etag) throw this.unexpected(res.status, 'multipart part');
        etags.push(etag);
      }
      const parts = etags.map((e, i) => partXml(i + 1, e)).join('');
      const xml = `<CompleteMultipartUpload>${parts}</CompleteMultipartUpload>`;
      const done = await this.send('POST', key, { body: new TextEncoder().encode(xml), query: { uploadId } });
      // S3 can return 200 with an <Error> body when completion fails after the response started.
      if (done.status !== 200 || /<Error>/.test(new TextDecoder().decode(done.body))) throw this.unexpected(done.status, 'multipart complete');
    } catch (err) {
      await this.send('DELETE', key, { query: { uploadId } }).catch(() => undefined);
      throw err;
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    assertKey(key, this.namespace);
    const res = await this.send('GET', key);
    if (res.status === 404) return null;
    if (res.status !== 200) throw this.unexpected(res.status, 'read');
    return res.body;
  }

  async delete(key: string): Promise<void> {
    assertKey(key, this.namespace);
    const res = await this.send('DELETE', key);
    if (res.status !== 204 && res.status !== 200 && res.status !== 404) throw this.unexpected(res.status, 'delete');
  }

  async exists(key: string): Promise<boolean> {
    return (await this.stat(key)) !== null;
  }

  async stat(key: string): Promise<{ sizeBytes: number } | null> {
    assertKey(key, this.namespace);
    const res = await this.send('HEAD', key);
    if (res.status === 404) return null;
    if (res.status !== 200) throw this.unexpected(res.status, 'stat');
    return { sizeBytes: Number(res.headers.get('content-length') ?? 0) };
  }

  async ping(): Promise<void> {
    const res = await this.send('HEAD', null);
    if (res.status !== 200) throw new StorageError('UNAVAILABLE', `Object storage bucket is not accessible (HTTP ${res.status})`);
  }

  async *list(): AsyncIterable<string> {
    for await (const { key } of this.listWithAge()) yield key;
  }

  /** One page of a ListObjectsV2 listing for a namespace. */
  private async listPage(ns: StorageNamespace, token: string | undefined): Promise<{ items: { key: string; lastModified: Date }[]; next: string | undefined }> {
    const query: Record<string, string> = { 'list-type': '2', prefix: `${ns}/` };
    if (token) query['continuation-token'] = token;
    const res = await this.send('GET', null, { query });
    if (res.status !== 200) throw this.unexpected(res.status, 'list');
    return parseListPage(new TextDecoder().decode(res.body));
  }

  async *listWithAge(): AsyncIterable<{ key: string; lastModified: Date }> {
    const namespaces: StorageNamespace[] = this.namespace ? [this.namespace] : ['evidence', 'reports'];
    for (const ns of namespaces) yield* this.listNamespace(ns);
  }

  /** One namespace, page by page: each page's token comes from the previous one, so this loops until there is no next token. */
  private async *listNamespace(ns: StorageNamespace): AsyncIterable<{ key: string; lastModified: Date }> {
    let token: string | undefined;
    do {
      const page = await this.listPage(ns, token); // NOSONAR: each page's token comes from the previous page, so this cannot run in parallel
      yield* page.items;
      token = page.next;
    } while (token);
  }
  /** Creates the bucket if it does not exist (local MinIO bootstrap: `bun run storage:init-bucket`). Never called by the server. */
  async ensureBucket(): Promise<'created' | 'exists'> {
    const head = await this.send('HEAD', null);
    if (head.status === 200) return 'exists';
    if (head.status !== 404) throw this.unexpected(head.status, 'bucket check');
    const res = await this.send('PUT', null);
    if (res.status !== 200) throw this.unexpected(res.status, 'bucket create');
    return 'created';
  }
}

function partXml(n: number, etag: string): string {
  const safe = etag.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  return `<Part><PartNumber>${n}</PartNumber><ETag>${safe}</ETag></Part>`;
}
