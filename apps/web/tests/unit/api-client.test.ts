import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { api, ApiError, SESSION_ENDED_EVENT, notifyMeChanged, clearReferenceCache } from '@/lib/api/client';

type Reply = { status?: number; body?: unknown; raw?: boolean };
let calls: { url: string; init: RequestInit }[] = [];
let queue: Reply[] = [];

function reply(r: Reply): Response {
  const status = r.status ?? 200;
  return {
    status,
    ok: status >= 200 && status < 300,
    json: () => (r.raw ? Promise.reject(new Error('no json')) : Promise.resolve(r.body)),
    blob: () => Promise.resolve(new Blob(['x'])),
  } as unknown as Response;
}

beforeEach(() => {
  calls = [];
  queue = [];
  notifyMeChanged(); // drop the cached /api/me between tests
  clearReferenceCache();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return reply(queue.shift() ?? { body: {} });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('api client', () => {
  it('login stores the CSRF token and sends it on later writes', async () => {
    queue.push({ body: { csrfToken: 'tok' } }, { body: { cycle: {} } });
    await api.login({ email: 'a@b.c', password: 'x' } as never);
    await api.createCycle({} as never);
    expect(calls[1].init.headers).toMatchObject({ 'X-CSRF-Token': 'tok', 'Content-Type': 'application/json' });
    expect(calls[1].url).toBe('http://api.test/api/cycles');
  });

  it('fetches the CSRF token via getMe before a write when none is held', async () => {
    await api.logout().catch(() => undefined); // clears token
    calls = [];
    queue.push({ body: { csrfToken: 'fresh' } }, { body: { success: true } });
    await api.logout();
    expect(calls.map((c) => c.url)).toEqual(['http://api.test/api/me', 'http://api.test/api/auth/logout']);
  });

  it('retries once after CSRF_INVALID', async () => {
    queue.push(
      { body: { csrfToken: 'a' } },
      { status: 403, body: { error: 'bad', code: 'CSRF_INVALID' } },
      { body: { csrfToken: 'b' } },
      { body: { team: {} } },
    );
    await api.getMe();
    await api.createTeam({} as never);
    expect(calls).toHaveLength(4);
    expect(calls[3].init.headers).toMatchObject({ 'X-CSRF-Token': 'b' });
  });

  it('shares one /api/me request between concurrent getMe callers and caches it', async () => {
    notifyMeChanged();
    calls = [];
    queue.push({ body: { csrfToken: 'm', user: { id: 'u' } } });
    const [a, b] = await Promise.all([api.getMe(), api.getMe()]);
    await api.getMe();
    expect(a).toBe(b);
    expect(calls).toHaveLength(1);
  });

  it('refetches /api/me after notifyMeChanged, a 401 or a failed request', async () => {
    notifyMeChanged();
    calls = [];
    queue.push({ body: { csrfToken: 'a' } }, { body: { csrfToken: 'b' } });
    await api.getMe();
    notifyMeChanged();
    await api.getMe();
    expect(calls).toHaveLength(2);

    queue.push({ status: 401, body: { error: 'no' } });
    await api.getTeams().catch(() => undefined);
    queue.push({ status: 500, body: { error: 'x' } }, { body: { csrfToken: 'c' } });
    await api.getMe().catch(() => undefined);
    await api.getMe();
    expect(calls.filter((c) => c.url.endsWith('/api/me'))).toHaveLength(4);
  });

  it('caches cycles, faculty and students until a write succeeds', async () => {
    await api.getMe(); // hold a CSRF token so the write below sends one request
    calls = [];
    queue.push({ body: { cycles: [1] } }, { body: { faculty: [] } });
    const first = await api.getCycles();
    await api.getCycles();
    await Promise.all([api.getFaculty(), api.getFaculty()]);
    expect(first).toEqual({ cycles: [1] });
    expect(calls.map((c) => c.url)).toEqual(['http://api.test/api/cycles', 'http://api.test/api/faculty']);

    queue.push({ body: { cycle: {} } }, { body: { cycles: [1, 2] } });
    await api.createCycle({} as never);
    expect(await api.getCycles()).toEqual({ cycles: [1, 2] });
    expect(calls.filter((c) => c.url.endsWith('/api/cycles'))).toHaveLength(3);
  });

  it('does not cache a failed reference list and drops the cache when the session ends', async () => {
    clearReferenceCache();
    calls = [];
    queue.push({ status: 500, body: { error: 'x' } }, { body: { students: [] } });
    await api.getStudents().catch(() => undefined);
    await api.getStudents();
    queue.push({ status: 401, body: { error: 'no' } }, { body: { students: [] } });
    await api.getTeams().catch(() => undefined);
    await api.getStudents();
    expect(calls.filter((c) => c.url.endsWith('/api/students'))).toHaveLength(3);
  });

  it('throws ApiError with message and code, and tolerates non-JSON bodies', async () => {
    queue.push({ status: 409, body: { error: 'Full', code: 'TEAM_FULL' } });
    await expect(api.getTeams()).rejects.toMatchObject({ status: 409, message: 'Full', code: 'TEAM_FULL' });
    queue.push({ status: 500, raw: true });
    const err = await api.getTeams().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe('Request failed');
    expect(err.code).toBeUndefined();
  });

  it('dispatches the session-ended event on 401 except for login', async () => {
    const seen = vi.fn();
    window.addEventListener(SESSION_ENDED_EVENT, seen);
    queue.push({ status: 401, body: { error: 'no' } });
    await api.getTeams().catch(() => undefined);
    expect(seen).toHaveBeenCalledTimes(1);
    queue.push({ status: 401, body: { error: 'no' } });
    await api.login({} as never).catch(() => undefined);
    expect(seen).toHaveBeenCalledTimes(1);
    window.removeEventListener(SESSION_ENDED_EVENT, seen);
  });

  it('pages through every team for pickers', async () => {
    const page = (n: number, ids: string[]) => ({ body: { teams: ids.map((id) => ({ id })), total: 201, page: n, pageSize: 100 } });
    queue.push(page(1, ['a']), page(2, ['b']), page(3, ['c']));
    const teams = await api.getAllTeamOverview({ cycleId: 'cy' });
    expect(teams.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(calls.map((c) => c.url.replace('http://api.test', ''))).toEqual([
      '/api/admin/teams?cycleId=cy&page=1&pageSize=100',
      '/api/admin/teams?cycleId=cy&page=2&pageSize=100',
      '/api/admin/teams?cycleId=cy&page=3&pageSize=100',
    ]);
  });

  it('builds query strings and encodes ids', async () => {
    await api.listNotifications({ limit: 5, cursor: 'c1' });
    await api.listNotifications();
    await api.getTeamOverview({ q: 'x y', page: 2, cycleId: '' });
    await api.getTeamOverview();
    await api.getUsers({ role: 'ADMIN' });
    await api.getUsers();
    await api.getTeamChangeRequests('PENDING' as never);
    await api.getTeamChangeRequests();
    await api.getTeam('a/b');
    expect(calls.map((c) => c.url.replace('http://api.test', ''))).toEqual([
      '/api/notifications?limit=5&cursor=c1',
      '/api/notifications',
      '/api/admin/teams?q=x+y&page=2',
      '/api/admin/teams',
      '/api/users?role=ADMIN',
      '/api/users',
      '/api/admin/team-change-requests?status=PENDING',
      '/api/admin/team-change-requests',
      '/api/teams/a%2Fb',
    ]);
  });

  it('exercises the write helpers with the right verbs and paths', async () => {
    queue.push({ body: { csrfToken: 't' } });
    await api.getMe();
    const file = new File(['d'], 'a.png', { type: 'image/png' });
    await api.uploadEvidence('v1', file, { caption: 'c', skip: '' });
    await api.addTeamMember('t', 's');
    await api.removeTeamMember('t', 's');
    await api.moveTeamMember('t', 's', 'u');
    await api.approveTeamChangeRequest('r');
    await api.approveTeamChangeRequest('r', 'ok');
    await api.rejectTeamChangeRequest('r', 'no');
    await api.bulkSetup({}, true);
    await api.setStudentGroup('s', null);
    await api.deleteEvidence('e');
    const form = calls[1].init;
    expect(form.body).toBeInstanceOf(FormData);
    expect(form.headers).not.toHaveProperty('Content-Type');
    const sig = calls.slice(2).map((c) => `${c.init.method} ${c.url.replace('http://api.test', '')}`);
    expect(sig).toContain('DELETE /api/teams/t/members/s');
    expect(sig).toContain('POST /api/admin/teams/bulk?dryRun=true');
    expect(sig).toContain('PUT /api/admin/students/s/group');
    expect(JSON.parse(String(calls[5].init.body))).toEqual({});
    expect(JSON.parse(String(calls[6].init.body))).toEqual({ note: 'ok' });
  });

  it('accept-invite and reset-password sign the user in', async () => {
    queue.push({ body: { csrfToken: 'x' } }, { body: { csrfToken: 'y' } });
    await api.acceptInvite({ token: 't', password: 'p' });
    await api.resetPassword({ token: 't', password: 'p' });
    expect(calls.map((c) => c.url)).toEqual(['http://api.test/api/auth/accept-invite', 'http://api.test/api/auth/reset-password']);
  });

  it('fetches report and evidence files, throwing ApiError on failure and signalling 401', async () => {
    expect(await api.fetchReportFile('r', 'pdf' as never)).toBeInstanceOf(Blob);
    expect(await api.fetchEvidenceFile('e')).toBeInstanceOf(Blob);
    const seen = vi.fn();
    window.addEventListener(SESSION_ENDED_EVENT, seen);
    queue.push({ status: 401, body: { error: 'x', code: 'C' } });
    await expect(api.fetchReportFile('r', 'pdf' as never)).rejects.toMatchObject({ status: 401, code: 'C' });
    queue.push({ status: 404, raw: true });
    await expect(api.fetchEvidenceFile('e')).rejects.toMatchObject({ status: 404, message: 'Request failed' });
    queue.push({ status: 401, raw: true });
    await expect(api.fetchEvidenceFile('e')).rejects.toBeInstanceOf(ApiError);
    expect(seen).toHaveBeenCalledTimes(2);
    window.removeEventListener(SESSION_ENDED_EVENT, seen);
  });
});

