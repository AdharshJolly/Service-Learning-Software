"use client";

import { useSyncExternalStore } from 'react';
import { notificationStore } from './runtime';
import type { NotificationsState } from './store';

const serverSnapshot = notificationStore.getState();

export function useNotifications(): NotificationsState {
  return useSyncExternalStore(notificationStore.subscribe, notificationStore.getState, () => serverSnapshot);
}
