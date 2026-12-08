import { randomBytes } from 'node:crypto';
import { sql } from '@service-learning/db';
import { app } from '../../src/app';
import { FX, withDb, setProjectStatus } from './fixtures';
import { API_ORIGIN, APP_ORIGIN, mutate, type Session } from './http';
import { rows } from './domain';

/** Milestone F test helpers (test database only). */

const rand = (n: number) => new Uint8Array(randomBytes(n));
const concat = (head: number[], tail: Uint8Array) => Uint8Array.from([...head, ...tail]);

/** Minimal byte strings with valid magic numbers; random tails keep every file's hash unique. */
export const fileBytes = {
  png: (size = 64) => concat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], rand(size)),
  jpeg: (size = 64) => concat([0xff, 0xd8, 0xff, 0xe0], rand(size)),
  webp: (size = 64) => concat([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], rand(size)),
  pdf: (size = 64) => concat([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a], rand(size)),
  text: () => new TextEncoder().encode('just some text, definitely not an image'),
  html: () => new TextEncoder().encode('<html><script>alert(1)</script></html>'),
  svg: () => new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
};

export interface UploadOpts {
  bytes?: Uint8Array;
  name?: string;
  type?: string;
  fields?: Record<string, string>;
  omitFile?: boolean;
  csrf?: string | null;
  origin?: string;
}

/** multipart/form-data upload exactly as a browser sends it (cookie + CSRF header + Origin). */
export async function upload(s: Session | null, visitId: string, o: UploadOpts = {}) {
  const form = new FormData();
  if (!o.omitFile) {
    const bytes = o.bytes ?? fileBytes.png();
    form.set('file', new File([bytes], o.name ?? 'photo.png', { type: o.type ?? 'image/png' }));
  }
  for (const [k, v] of Object.entries(o.fields ?? {})) form.set(k, v);
  const headers: Record<string, string> = { Origin: o.origin ?? APP_ORIGIN };
  if (s) headers.Cookie = s.cookie;
  const csrf = o.csrf === undefined ? s?.csrf : o.csrf;
  if (csrf) headers['X-CSRF-Token'] = csrf;
  // Encode the form the way a browser does, with its Content-Length, so the upload budget reserves the real size.
  const url = `${API_ORIGIN}/api/field-visits/${visitId}/evidence`;
  const encoded = new Request(url, { method: 'POST', body: form });
  const body = await encoded.arrayBuffer();
  headers['Content-Type'] = encoded.headers.get('content-type')!;
  headers['Content-Length'] = String(body.byteLength);
  return app.request(url, { method: 'POST', headers, body });
}

export const visitBody = (over: Record<string, unknown> = {}) => ({
  title: 'Baseline survey', purpose: 'Meet the community lead and survey needs', visitedAt: new Date(Date.now() - 86_400_000).toISOString(), ...over,
});

/** Reset F state for the two fixture projects: both IN_PROGRESS (A overridable), each with a community. */
export async function arrangeFieldWork(statusA: Parameters<typeof setProjectStatus>[1] = 'IN_PROGRESS') {
  await withDb(async (db) => {
    await db.execute(sql`DELETE FROM evidence`);
    await db.execute(sql`DELETE FROM field_visits`);
    await db.execute(sql`DELETE FROM communities`);
  });
  await setProjectStatus(FX.projectA, statusA);
  await setProjectStatus(FX.projectB, 'IN_PROGRESS');
  await withDb(async (db) => {
    await db.execute(sql`INSERT INTO communities (project_id, name, location) VALUES (${FX.projectA}, 'Community A', 'Village A'), (${FX.projectB}, 'Community B', 'Village B')`);
  });
}

export async function makeVisit(s: Session, projectId: string, over: Record<string, unknown> = {}) {
  const res = await mutate(`/api/projects/${projectId}/field-visits`, s, 'POST', visitBody(over));
  if (res.status !== 200) throw new Error(`makeVisit failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { visit: { id: string } }).visit.id;
}

export async function makeEvidence(s: Session, visitId: string, o: UploadOpts = {}) {
  const res = await upload(s, visitId, o);
  if (res.status !== 200) throw new Error(`makeEvidence failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { evidence: { id: string } }).evidence.id;
}

export const evidenceRow = async (id: string) =>
  (await rows<{ deleted_at: Date | null; deleted_by_user_id: string | null; storage_key: string; content_sha256: string; file_name: string; mime_type: string; type: string; size_bytes: number; uploaded_by_id: string; latitude: number | null; longitude: number | null; location_source: string | null }>(sql`SELECT * FROM evidence WHERE id = ${id}`))[0];

export const evidenceCount = async (visitId: string) =>
  (await rows<{ n: number }>(sql`SELECT count(*)::int n FROM evidence WHERE visit_id = ${visitId} AND deleted_at IS NULL`))[0]!.n;

export const code = async (res: Response) => ((await res.clone().json()) as { code?: string }).code;
