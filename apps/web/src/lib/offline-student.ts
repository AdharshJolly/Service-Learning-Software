'use client';

import { api } from '@/lib/api';
import { API_URL } from '@/lib/api/config';

const OWNER_KEY = 'sl-offline-student';

export function hasOfflineAccess() {
  try { return Boolean(localStorage.getItem(OWNER_KEY)); } catch { return false; }
}

export function clearOfflineAccess() {
  try { localStorage.removeItem(OWNER_KEY); } catch { /* Storage can be disabled. */ }
}

export function checkOfflineOwner(user: { id: string; role: string }) {
  try {
    const raw = localStorage.getItem(OWNER_KEY);
    if (raw && (user.role !== 'STUDENT' || JSON.parse(raw).owner !== user.id)) clearOfflineAccess();
  } catch { clearOfflineAccess(); }
}

export async function prepareOfflineStudent() {
  if (!('serviceWorker' in navigator) || !('indexedDB' in window)) {
    throw new Error('This browser cannot prepare the offline workspace.');
  }
  const { user } = await api.getMe();
  if (user.role !== 'STUDENT' || !user.teamId) throw new Error('Join a student team before preparing offline work.');
  const [detail, progress] = await Promise.all([api.getTeam(user.teamId), api.getWeeklyUpdates(user.teamId)]);
  const weeks = progress.weeks.flatMap((week) => {
    const update = progress.updates.find((entry) => entry.weekNumber === week.weekNumber);
    if (update?.status === 'SUBMITTED' || update?.status === 'REVIEWED') return [];
    return [{
      ...week,
      version: update?.updatedAt ?? null,
      status: update?.status ?? 'PENDING',
      fields: {
        summary: update?.summary ?? '',
        workCompleted: update?.workCompleted ?? '',
        challenges: update?.challenges ?? '',
        nextSteps: update?.nextSteps ?? '',
      },
    }];
  });
  await navigator.serviceWorker.register('/student-offline-sw.js');
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Offline files could not be downloaded. Reconnect and try again.')), 12_000);
    void navigator.serviceWorker.ready.then(() => {
      window.clearTimeout(timer);
      resolve();
    }, (err: unknown) => {
      window.clearTimeout(timer);
      reject(err);
    });
  });
  localStorage.setItem(OWNER_KEY, JSON.stringify({
    owner: user.id, teamId: user.teamId, api: API_URL, weeks,
    projectId: detail.project?.id ?? null,
    canVisit: detail.fieldWork?.canRecordVisits ?? (detail.project?.status === 'IN_PROGRESS' && Boolean(detail.community)),
  }));
}
