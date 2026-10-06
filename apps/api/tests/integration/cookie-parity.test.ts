import { beforeAll, describe, expect, it } from 'vitest';
import { handleStreamRequest, NOTIFICATION_STREAM_PATH, type SocketData } from '../../src/notifications/ws';
import { resetAndSeed } from '../support/fixtures';
import { APP_ORIGIN, call, login } from '../support/http';

/**
 * The REST/session path (app.ts) and the WebSocket upgrade path (notifications/ws.ts) each own a copy of the session cookie
 * name. Neither is exported, so parity is proven behaviourally: the name the REST login actually issues must authenticate on
 * BOTH paths, and a renamed cookie must authenticate on NEITHER. Changing either copy independently fails this file.
 */
let issuedName = '';
let token = '';

function upgradeRequest(cookie: string): Request {
  return new Request(`https://api.service-learning.test${NOTIFICATION_STREAM_PATH}`, {
    headers: { Upgrade: 'websocket', Origin: APP_ORIGIN, Cookie: cookie },
  });
}

async function wsUpgrade(cookie: string): Promise<{ status: number; data: SocketData | null }> {
  let data: SocketData | null = null;
  const res = await handleStreamRequest(upgradeRequest(cookie), {
    upgrade: (_req, opts) => {
      data = opts.data;
      return true;
    },
  });
  return { status: res?.status ?? -1, data };
}

beforeAll(async () => {
  await resetAndSeed(process.env.TEST_DATABASE_URL!);
  const s = await login('student-a@e2e.test');
  // Derive the name from the real Set-Cookie header, not from a literal.
  const first = s.setCookie.split(';')[0] ?? '';
  const eq = first.indexOf('=');
  issuedName = first.slice(0, eq);
  token = first.slice(eq + 1);
});

describe('REST and WebSocket resolve the same session cookie name', () => {
  it('login issues a host-prefixed session cookie', () => {
    expect(issuedName).toMatch(/^__Host-/);
    expect(token.length).toBeGreaterThan(10);
  });

  it('the issued cookie authenticates over REST', async () => {
    const res = await call('/api/me', { session: { cookie: `${issuedName}=${token}` } });
    expect(res.status).toBe(200);
  });

  it('the same issued cookie authenticates the WebSocket upgrade', async () => {
    const { status, data } = await wsUpgrade(`${issuedName}=${token}`);
    expect(status).toBe(200);
    expect(data?.userId).toBeTruthy();
  });

  it('a renamed cookie is rejected by REST', async () => {
    const res = await call('/api/me', { session: { cookie: `${issuedName}_x=${token}` } });
    expect(res.status).toBe(401);
  });

  it('a renamed cookie is rejected by the WebSocket upgrade', async () => {
    const { status, data } = await wsUpgrade(`${issuedName}_x=${token}`);
    expect(status).toBe(401);
    expect(data).toBeNull();
  });

  it('dropping the __Host- prefix is rejected by both paths', async () => {
    const bare = issuedName.replace(/^__Host-/, '');
    expect((await call('/api/me', { session: { cookie: `${bare}=${token}` } })).status).toBe(401);
    expect((await wsUpgrade(`${bare}=${token}`)).status).toBe(401);
  });
});
