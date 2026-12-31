'use client';

import type { CreateFieldVisitInput, WeeklyUpdateInput } from '@service-learning/validation';
import { api, ApiError, type EvidenceUploadMeta, type FieldVisit, type WeeklyUpdate } from '@/lib/api';

const PREFIX = 'sl-pending:';
export const QUEUE_CHANGED = 'sl:queue-changed';
const SYNCED = 'sl:student-synced';
let owner: string | undefined;

export function clearOfflineAccess() {
  owner = undefined;
  try { localStorage.removeItem('sl-offline-student'); } catch { /* Storage disabled. */ }
}

export function checkOfflineOwner(user: { id: string; role: string }) {
  clearOfflineAccess();
  if (user.role === 'STUDENT') owner = user.id;
}

type Visit = { kind: 'visit' | 'edit'; id: string; projectId: string; body: CreateFieldVisitInput };
type Report = { kind: 'report'; id: string; body: WeeklyUpdateInput };
type Job = Visit | Report;
type Photo = { id: string; file: File; meta?: EvidenceUploadMeta };
// Retain the previous IndexedDB shape so unsent visits and photos survive the upgrade.
type FileRow = {
  id: string; owner: string; visitId?: string; projectId: string; title: string;
  purpose: string; outcome: string; visitedAt: string; photos: Photo[];
};
type SyncResult = { kind: 'visit' | 'edit'; id: string } | { kind: 'file'; id: string; fileIds: string[] } | { kind: 'report'; update: WeeklyUpdate };

export function onStudentSync(listener: (result: SyncResult) => void) {
  const handle = (event: Event) => listener((event as CustomEvent<SyncResult>).detail);
  window.addEventListener(SYNCED, handle);
  return () => window.removeEventListener(SYNCED, handle);
}

function changed() {
  window.dispatchEvent(new Event(QUEUE_CHANGED));
}

function key(user: string, job: Job) {
  return `${PREFIX}${user}:${job.kind}:${job.id}`;
}

function jobs(user: string): Job[] {
  return Object.keys(localStorage).filter(k => k.startsWith(`${PREFIX}${user}:`))
    .map(k => JSON.parse(localStorage.getItem(k)!) as Job).filter(Boolean);
}

function enqueue(user: string | undefined, job: Job) {
  if (!user || user !== owner) throw new Error('Could not verify the student account. Keep this page open and reconnect.');
  try { localStorage.setItem(key(user, job), JSON.stringify(job)); }
  catch { throw new Error('Could not save on this device. Check browser storage and try again.'); }
  changed();
}

// Wait for commit, not just request completion. Quota errors can occur on commit.
async function files<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('sl-offline-work', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('visits', { keyPath: 'id' }).createIndex('owner', 'owner');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open offline storage.'));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('visits', mode);
      const request = operation(tx.objectStore('visits'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error('The offline storage transaction was aborted.'));
    });
  } finally { db.close(); }
}

async function fileRows(user: string): Promise<FileRow[]> {
  return 'indexedDB' in window ? files('readonly', store => store.index('owner').getAll(user)) : [];
}

export type PendingStudentVisit = { id: string; projectId: string; title: string; pendingPhotos: number };

export async function readPendingStudentVisits(projectId: string, visits: FieldVisit[]): Promise<PendingStudentVisit[]> {
  const user = owner;
  if (!user) return [];
  const rows = await fileRows(user);
  if (owner !== user) return [];
  const pending = jobs(user).flatMap(job => job.kind !== 'report' && job.projectId === projectId
    ? [{ id: job.id, projectId, title: job.body.title, pendingPhotos: 0 }] : []);
  for (const row of rows) {
    const item = pending.find(v => v.id === (row.visitId ?? row.id));
    if (item) item.pendingPhotos += row.photos.length;
    else if (row.visitId) {
      const visit = visits.find(v => v.id === row.visitId);
      if (visit) pending.push({ id: visit.id, projectId, title: visit.title, pendingPhotos: row.photos.length });
    } else if (row.projectId === projectId) {
      pending.push({ id: row.id, projectId, title: row.title, pendingPhotos: row.photos.length });
    }
  }
  return pending;
}

async function attempt<T>(send: () => Promise<T>, save: () => void | Promise<void>) {
  try {
    if (!navigator.onLine) throw new TypeError('Offline');
    return await send();
  } catch (err) {
    if (!(err instanceof TypeError) || !owner) throw err;
    await save();
    return null;
  }
}

export async function recordVisit(projectId: string, body: CreateFieldVisitInput) {
  const user = owner;
  const id = crypto.randomUUID();
  const payload = { ...body, clientId: id };
  const result = await attempt(() => api.createFieldVisit(projectId, payload),
    () => enqueue(user, { kind: 'visit', id, projectId, body: payload }));
  return { id: result?.visit.id ?? id, visit: result?.visit };
}

export function editVisit(projectId: string, id: string, body: CreateFieldVisitInput) {
  const user = owner;
  return attempt(() => api.updateFieldVisit(id, body), () => enqueue(user, { kind: 'edit', id, projectId, body }));
}

export async function saveReport(user: string, body: WeeklyUpdateInput) {
  const job: Report = { kind: 'report', id: `${body.teamId}:${body.weekNumber}`, body };
  let previous: string | null = null;
  try { previous = localStorage.getItem(key(user, job)); } catch { /* Online saves still work. */ }
  const result = await attempt(() => api.saveWeeklyUpdate(body), () => enqueue(user, job));
  if (result && owner === user && previous) {
    if (localStorage.getItem(key(user, job)) === previous) localStorage.removeItem(key(user, job));
    changed();
  }
  return result;
}

/** `id` names the file if it has to be queued, so the caller can recognise it when it syncs. */
export async function attachEvidence(visitId: string, file: File, meta: EvidenceUploadMeta, id = crypto.randomUUID()) {
  const user = owner;
  const payload = { ...meta, clientId: id };
  async function save() {
    if (!user || owner !== user || !('indexedDB' in window)) throw new Error('Cannot store this file locally. Reconnect and retry.');
    await files('readwrite', store => store.add({ owner: user, id, visitId, photos: [{ id, file, meta: payload }] }));
    changed();
  }
  let awaitingVisit = false;
  try { awaitingVisit = Boolean(user && localStorage.getItem(`${PREFIX}${user}:visit:${visitId}`)); }
  catch { /* Storage restrictions should not prevent online uploads. */ }
  if (awaitingVisit) {
    await save();
    return null;
  }
  return attempt(() => api.uploadEvidence(visitId, file, payload), save);
}

function cleanDraft(user: string, body: WeeklyUpdateInput) {
  const k = `weekly-draft:${user}:${body.teamId}:${body.weekNumber}`;
  const draft = JSON.parse(localStorage.getItem(k) ?? 'null');
  if (draft?.fields && (['summary', 'workCompleted', 'challenges', 'nextSteps'] as const)
    .every(field => draft.fields[field] === body[field])) localStorage.removeItem(k);
}

type Replay = Awaited<ReturnType<typeof api.studentReplay>>;

async function syncJob(user: string, job: Job, replay: Replay): Promise<SyncResult> {
  if (job.kind === 'report') {
    const { update } = await replay.weekly(job.body).catch(async err => {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      // A lost acknowledgement can make a retry conflict with our own write.
      const { teamId, weekNumber, action, expectedWeekStart } = job.body;
      const { updates, weeks } = await api.getWeeklyUpdates(teamId);
      const saved = updates.find(row => row.weekNumber === weekNumber);
      const week = weeks.find(row => row.weekNumber === weekNumber);
      if (!saved || week?.start !== expectedWeekStart) throw err;
      const submitted = saved.status === 'SUBMITTED' || saved.status === 'REVIEWED';
      const same = (['summary', 'workCompleted', 'challenges', 'nextSteps'] as const)
        .every(field => (saved[field] ?? '') === (job.body[field] ?? ''));
      if (!same || submitted !== (action === 'SUBMIT')) throw err;
      return { update: saved };
    });
    if (!update?.id || update.teamId !== job.body.teamId || update.weekNumber !== job.body.weekNumber) {
      throw new Error('Report was not confirmed.');
    }
    try { cleanDraft(user, job.body); } catch { /* The server already confirmed this report. */ }
    return { kind: 'report', update };
  }
  const { visit } = job.kind === 'visit' ? await replay.visit(job.projectId, job.body) : await replay.edit(job.id, job.body);
  if (visit.id !== job.id) throw new Error('Visit was not confirmed.');
  return { kind: job.kind, id: job.id };
}

async function syncFiles(row: FileRow, replay: Replay): Promise<SyncResult> {
  const { owner: user, id, projectId, title, purpose, outcome, visitedAt } = row;
  if (!row.visitId) {
    const { visit } = await replay.visit(projectId, { clientId: id, title, purpose, outcome, visitedAt });
    if (visit.id !== id) throw new Error('Visit was not confirmed.');
  }
  for (const photo of row.photos) {
    if (user !== owner) throw new Error('Account changed.');
    const { evidence } = await replay.evidence(row.visitId ?? id, photo.file, { ...photo.meta, clientId: photo.id }); // NOSONAR: photos upload one at a time in order
    if (evidence.id !== photo.id) throw new Error('File was not confirmed.');
  }
  await files('readwrite', store => store.delete(id));
  return { kind: 'file' as const, id: row.visitId ?? id, fileIds: row.photos.map(photo => photo.id) };
}

type QueueItem = ReturnType<typeof jobs>[number] | FileRow;

/** Replays one queued item. Resolves null when the item changed or was already handled and must be skipped. */
async function syncItem(user: string, item: QueueItem, replay: Replay): Promise<SyncResult | null> {
  if (!('kind' in item)) {
    if (item.visitId && localStorage.getItem(`${PREFIX}${user}:visit:${item.visitId}`)) return null;
    return syncFiles(item, replay);
  }
  const k = key(user, item);
  const raw = JSON.stringify(item);
  if (localStorage.getItem(k) !== raw) return null;
  const result = await syncJob(user, item, replay);
  if (localStorage.getItem(k) === raw) localStorage.removeItem(k);
  return result;
}

function syncErrorText(item: QueueItem, err: unknown): string {
  const reportChanged = 'kind' in item && item.kind === 'report' && err instanceof ApiError && err.status === 409;
  return reportChanged
    ? 'A report changed. Review your saved text in Weekly progress before saving again.'
    : 'Some work could not sync. Check your entries and try again.';
}

/** Replays the queue in order, one item at a time, so a dropped connection stops it. Returns how many synced and the last failure. */
async function replayQueue(user: string, items: QueueItem[], replay: Awaited<ReturnType<typeof api.studentReplay>>) {
  let synced = 0;
  let error = '';
  for (const item of items) {
    if (owner !== user) break;
    try {
      const result = await syncItem(user, item, replay); // NOSONAR: sequential by design
      if (!result) continue;
      synced++;
      if (owner === user) window.dispatchEvent(new CustomEvent(SYNCED, { detail: result }));
    } catch (err) {
      if (err instanceof TypeError) break;
      error = syncErrorText(item, err);
    }
  }
  return { synced, error };
}

export async function syncStudentWork(user: string) {
  const text = jobs(user);
  const media = await fileRows(user);
  const total = text.length + media.length;
  if (!total || user !== owner || !navigator.onLine) return { count: total, error: '' };
  const replay = await api.studentReplay(user);
  const { synced, error } = await replayQueue(user, [...text, ...media], replay);
  return { count: total - synced, error };
}
