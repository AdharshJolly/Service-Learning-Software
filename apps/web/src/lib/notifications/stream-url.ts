export const NOTIFICATION_STREAM_PATH = '/api/notifications/stream';

/** https://api.example -> wss://api.example. The browser attaches the session cookie to the handshake itself. */
export function streamUrl(apiUrl: string): string {
  const u = new URL(NOTIFICATION_STREAM_PATH, apiUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  return u.toString();
}
