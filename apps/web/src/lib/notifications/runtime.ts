import { api, SESSION_ENDED_EVENT } from '@/lib/api';
import { API_URL } from '@/lib/api/config';
import { NotificationStore, type SocketLike } from './store';
import { streamUrl } from './stream-url';

export { NOTIFICATION_STREAM_PATH, streamUrl } from './stream-url';

export const notificationStore = new NotificationStore({
  api,
  createSocket: () => new WebSocket(streamUrl(API_URL)) as unknown as SocketLike,
});

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => notificationStore.reconnectNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') notificationStore.reconnectNow();
  });
  window.addEventListener(SESSION_ENDED_EVENT, () => notificationStore.stop());
}
