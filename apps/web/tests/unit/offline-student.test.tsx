import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockApi, MockApiError } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    MockApiError,
    mockApi: {
      createFieldVisit: vi.fn(),
      updateFieldVisit: vi.fn(),
      saveWeeklyUpdate: vi.fn(),
      uploadEvidence: vi.fn(),
      getWeeklyUpdates: vi.fn(),
      studentReplay: vi.fn(),
    },
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));

import { StudentSync } from '@/components/field-work/student-sync';
import {
  QUEUE_CHANGED, attachEvidence, checkOfflineOwner, clearOfflineAccess, editVisit, onStudentSync,
  readPendingStudentVisits, recordVisit, saveReport, syncStudentWork,
} from '@/lib/offline-student';

const USER = 'student-1';
const visitBody = { title: 'Visit', purpose: 'p', outcome: 'o', visitedAt: '2026-03-01T10:00:00.000Z' };
const reportBody = {
  teamId: 'team-1', weekNumber: 2, action: 'SAVE' as const, expectedWeekStart: '2026-03-02',
  summary: 's', workCompleted: 'w', challenges: 'c', nextSteps: 'n',
};
const replay = { visit: vi.fn(), edit: vi.fn(), weekly: vi.fn(), evidence: vi.fn() };

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true });
}
const pendingKeys = () => Object.keys(localStorage).filter(k => k.startsWith('sl-pending:'));

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  setOnline(true);
  mockApi.studentReplay.mockResolvedValue(replay);
  checkOfflineOwner({ id: USER, role: 'STUDENT' });
});
afterEach(() => {
  clearOfflineAccess();
  setOnline(true);
});

describe('offline owner', () => {
  it('only grants offline access to students', async () => {
    checkOfflineOwner({ id: 'f1', role: 'FACULTY' });
    setOnline(false);
    await expect(recordVisit('p1', visitBody)).rejects.toBeInstanceOf(TypeError);
  });

  it('survives storage being disabled when clearing', () => {
    const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('denied'); });
    expect(() => clearOfflineAccess()).not.toThrow();
    spy.mockRestore();
  });
});

describe('queueing while offline', () => {
  it('sends visits straight to the API when online', async () => {
    mockApi.createFieldVisit.mockResolvedValue({ visit: { id: 'v1' } });
    const result = await recordVisit('p1', visitBody);
    expect(result.id).toBe('v1');
    expect(pendingKeys()).toHaveLength(0);
  });

  it('queues a visit with a client id when offline and announces the change', async () => {
    setOnline(false);
    const changed = vi.fn();
    window.addEventListener(QUEUE_CHANGED, changed);
    const result = await recordVisit('p1', visitBody);
    window.removeEventListener(QUEUE_CHANGED, changed);
    expect(result.visit).toBeUndefined();
    expect(pendingKeys()).toEqual([`sl-pending:${USER}:visit:${result.id}`]);
    expect(changed).toHaveBeenCalled();
  });

  it('queues when the network request fails but rethrows real API errors', async () => {
    mockApi.createFieldVisit.mockRejectedValueOnce(new TypeError('fetch failed'));
    await recordVisit('p1', visitBody);
    expect(pendingKeys()).toHaveLength(1);
    mockApi.createFieldVisit.mockRejectedValueOnce(new MockApiError(400, 'bad'));
    await expect(recordVisit('p1', visitBody)).rejects.toThrow('bad');
    expect(pendingKeys()).toHaveLength(1);
  });

  it('queues visit edits and report saves offline', async () => {
    setOnline(false);
    await editVisit('p1', 'v9', visitBody);
    await saveReport(USER, reportBody);
    expect(pendingKeys().sort()).toEqual([`sl-pending:${USER}:edit:v9`, `sl-pending:${USER}:report:team-1:2`]);
  });

  it('reports a clear error when the device cannot store the job', async () => {
    setOnline(false);
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    await expect(recordVisit('p1', visitBody)).rejects.toThrow('Could not save on this device');
    spy.mockRestore();
  });

  it('refuses to queue once the owner is cleared', async () => {
    setOnline(false);
    clearOfflineAccess();
    await expect(recordVisit('p1', visitBody)).rejects.toBeInstanceOf(TypeError);
  });

  it('drops a stale queued report once an online save succeeds', async () => {
    setOnline(false);
    await saveReport(USER, reportBody);
    expect(pendingKeys()).toHaveLength(1);
    setOnline(true);
    mockApi.saveWeeklyUpdate.mockResolvedValue({ update: { id: 'u1' } });
    await saveReport(USER, reportBody);
    expect(pendingKeys()).toHaveLength(0);
  });
});

describe('evidence', () => {
  const file = new File(['x'], 'a.png', { type: 'image/png' });
  const meta = { caption: 'c' } as never;

  it('uploads online', async () => {
    mockApi.uploadEvidence.mockResolvedValue({ evidence: { id: 'e1' } });
    await attachEvidence('v1', file, meta);
    expect(mockApi.uploadEvidence).toHaveBeenCalledWith('v1', file, expect.objectContaining({ clientId: expect.any(String) }));
  });

  it('cannot store files offline without IndexedDB', async () => {
    setOnline(false);
    await expect(attachEvidence('v1', file, meta)).rejects.toThrow('Cannot store this file locally');
  });

  it('waits for a queued visit instead of uploading', async () => {
    setOnline(false);
    const { id } = await recordVisit('p1', visitBody);
    setOnline(true);
    await expect(attachEvidence(id, file, meta)).rejects.toThrow('Cannot store this file locally');
    expect(mockApi.uploadEvidence).not.toHaveBeenCalled();
  });
});

describe('readPendingStudentVisits', () => {
  it('lists queued visits for the project only', async () => {
    setOnline(false);
    const a = await recordVisit('p1', visitBody);
    await recordVisit('p2', { ...visitBody, title: 'Other' });
    const list = await readPendingStudentVisits('p1', []);
    expect(list).toEqual([{ id: a.id, projectId: 'p1', title: 'Visit', pendingPhotos: 0 }]);
  });

  it('is empty without an owner', async () => {
    clearOfflineAccess();
    expect(await readPendingStudentVisits('p1', [])).toEqual([]);
  });
});

describe('syncStudentWork', () => {
  it('does nothing when the queue is empty', async () => {
    expect(await syncStudentWork(USER)).toEqual({ count: 0, error: '' });
    expect(mockApi.studentReplay).not.toHaveBeenCalled();
  });

  it('does not sync while offline', async () => {
    setOnline(false);
    await recordVisit('p1', visitBody);
    expect(await syncStudentWork(USER)).toEqual({ count: 1, error: '' });
    expect(mockApi.studentReplay).not.toHaveBeenCalled();
  });

  it('replays visits, edits and reports, clears them and announces each result', async () => {
    setOnline(false);
    const { id } = await recordVisit('p1', visitBody);
    await editVisit('p1', 'v9', visitBody);
    await saveReport(USER, reportBody);
    setOnline(true);
    replay.visit.mockResolvedValue({ visit: { id } });
    replay.edit.mockResolvedValue({ visit: { id: 'v9' } });
    replay.weekly.mockResolvedValue({ update: { id: 'u1', teamId: 'team-1', weekNumber: 2 } });
    const seen: string[] = [];
    const off = onStudentSync(result => seen.push(result.kind));
    const outcome = await syncStudentWork(USER);
    off();
    expect(outcome).toEqual({ count: 0, error: '' });
    expect(seen.sort()).toEqual(['edit', 'report', 'visit']);
    expect(pendingKeys()).toHaveLength(0);
  });

  it('removes a matching weekly draft after a confirmed report', async () => {
    setOnline(false);
    await saveReport(USER, reportBody);
    setOnline(true);
    localStorage.setItem(`weekly-draft:${USER}:team-1:2`, JSON.stringify({ fields: reportBody }));
    replay.weekly.mockResolvedValue({ update: { id: 'u1', teamId: 'team-1', weekNumber: 2 } });
    await syncStudentWork(USER);
    expect(localStorage.getItem(`weekly-draft:${USER}:team-1:2`)).toBeNull();
  });

  it('keeps jobs and reports a message when the server rejects them', async () => {
    setOnline(false);
    await recordVisit('p1', visitBody);
    setOnline(true);
    replay.visit.mockRejectedValue(new MockApiError(400, 'bad'));
    const outcome = await syncStudentWork(USER);
    expect(outcome.count).toBe(1);
    expect(outcome.error).toMatch(/could not sync/i);
    expect(pendingKeys()).toHaveLength(1);
  });

  it('rejects a visit the server did not confirm', async () => {
    setOnline(false);
    await recordVisit('p1', visitBody);
    setOnline(true);
    replay.visit.mockResolvedValue({ visit: { id: 'someone-else' } });
    expect((await syncStudentWork(USER)).error).toMatch(/could not sync/i);
  });

  it('stops quietly on a network failure', async () => {
    setOnline(false);
    await recordVisit('p1', visitBody);
    setOnline(true);
    replay.visit.mockRejectedValue(new TypeError('fetch failed'));
    expect(await syncStudentWork(USER)).toEqual({ count: 1, error: '' });
  });

  it('adopts the saved report when a retry conflicts with our own earlier write', async () => {
    setOnline(false);
    await saveReport(USER, reportBody);
    setOnline(true);
    replay.weekly.mockRejectedValue(new MockApiError(409, 'conflict'));
    mockApi.getWeeklyUpdates.mockResolvedValue({
      updates: [{ id: 'u1', teamId: 'team-1', weekNumber: 2, status: 'DRAFT', summary: 's', workCompleted: 'w', challenges: 'c', nextSteps: 'n' }],
      weeks: [{ weekNumber: 2, start: '2026-03-02' }],
    });
    expect(await syncStudentWork(USER)).toEqual({ count: 0, error: '' });
  });

  it('asks the student to review a report that really conflicts', async () => {
    setOnline(false);
    await saveReport(USER, reportBody);
    setOnline(true);
    replay.weekly.mockRejectedValue(new MockApiError(409, 'conflict'));
    mockApi.getWeeklyUpdates.mockResolvedValue({
      updates: [{ id: 'u1', teamId: 'team-1', weekNumber: 2, status: 'DRAFT', summary: 'different' }],
      weeks: [{ weekNumber: 2, start: '2026-03-02' }],
    });
    expect((await syncStudentWork(USER)).error).toMatch(/report changed/i);
  });

  it('skips work for a different account', async () => {
    setOnline(false);
    await recordVisit('p1', visitBody);
    setOnline(true);
    expect(await syncStudentWork('someone-else')).toEqual({ count: 0, error: '' });
  });
});

describe('StudentSync banner', () => {
  it('stays hidden when nothing is pending', async () => {
    render(<StudentSync userId={USER} />);
    await waitFor(() => expect(mockApi.studentReplay).not.toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says how many items wait and reacts to the queue changing', async () => {
    setOnline(false);
    render(<StudentSync userId={USER} />);
    expect(await screen.findByRole('status')).toHaveTextContent(/offline/i);
    await recordVisit('p1', visitBody);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/1 pending/));
  });

  it('shows the sync error and then confirms once the work syncs', async () => {
    setOnline(false);
    const { id } = await recordVisit('p1', visitBody);
    setOnline(true);
    replay.visit.mockRejectedValueOnce(new MockApiError(400, 'bad'));
    render(<StudentSync userId={USER} />);
    expect(await screen.findByRole('status')).toHaveTextContent(/could not sync/i);
    replay.visit.mockResolvedValue({ visit: { id } });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/all pending work synced/i));
  });

  it('warns when pending uploads cannot be checked', async () => {
    mockApi.studentReplay.mockRejectedValue(new Error('boom'));
    setOnline(false);
    await recordVisit('p1', visitBody);
    setOnline(true);
    render(<StudentSync userId={USER} />);
    expect(await screen.findByRole('status')).toHaveTextContent(/cannot check pending uploads/i);
  });
});
