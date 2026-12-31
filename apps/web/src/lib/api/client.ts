import type {
  CreateCycleInput, CreateTeamInput, UpdateTeamInput, WeeklyUpdateInput,
  FacultyReviewInput, CreateProjectInput, UpdateProjectInput, UpdateProjectStatusInput, UpdateUserStatusInput, LoginInput,
  UpsertCommunityInput, CreateUserInput, CreateFieldVisitInput, UpdateFieldVisitInput, CreateReportInput,
} from '@service-learning/validation';
import { API_URL } from './config';
import type {
  AdminUser, AdminUserPage, Cycle, CycleAccess, EditAccessRequestRow, EditAccessStatus, FacultyProfile, FacultyReview, LoginResponse, MeResponse, Project, ProjectWeek,
  StudentProfile, Team, TeamDetail, TeamMonitoring, FacultyOverview, WeeklyUpdate, Community, FieldVisit, FieldVisitDetail, EvidenceItem, EvidenceUploadMeta, ReportMeta, ReportFormat, ReportJob, NotificationPage, BulkResult, BulkSetupBody, TeamOverviewPage, CreatedUserResult, AccountLinkResult,
  TeamChangeRequestRow, TeamChangeStatus, TeamFill,
  TeamSizeSettings, ClassRow, ClassGroupRow, FacultyClassAssignmentInput,
} from './types';

/** Fired when the API answers 401 to an authenticated request. */
export const SESSION_ENDED_EVENT = 'sl:session-ended';

/** Fired when something the `/api/me` answer depends on changed (proposal submitted, a new notification). */
export const ME_CHANGED_EVENT = 'sl:me-changed';

export function notifyMeChanged() {
  mePromise = null; // cleared before listeners run, so their getMe() refetches
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ME_CHANGED_EVENT));
}

/**
 * One shared `/api/me` answer per session: the shell, the role guard, the pages and the CSRF
 * bootstrap all ask for it on the same load, so they share one request. Cleared whenever the
 * session or the answer can change (login, logout, 401, CSRF_INVALID, notifyMeChanged).
 */
let mePromise: Promise<MeResponse> | null = null;
/** When the shared answer settled; it is re-fetched after ME_TTL_MS. Null while a request is in flight. */
let meSettledAt: number | null = null;
const ME_TTL_MS = 30_000;

/**
 * Short-lived cache for admin reference lists (cycles, faculty, students) that several admin
 * pages load on every visit. Any successful write clears it, so a page never shows a list older
 * than the user's own last change; the TTL bounds staleness from changes made by someone else.
 */
const REF_TTL_MS = 60_000;
const refCache = new Map<string, { at: number; promise: Promise<unknown> }>();

function cachedGet<T>(path: string): Promise<T> {
  const hit = refCache.get(path);
  if (hit && Date.now() - hit.at < REF_TTL_MS) return hit.promise as Promise<T>;
  const promise = request<T>('GET', path);
  const entry = { at: Date.now(), promise };
  refCache.set(path, entry);
  // A failed answer is never cached.
  promise.catch(() => { if (refCache.get(path) === entry) refCache.delete(path); });
  return promise;
}

/** Drops cached reference lists; called after every successful write and when the session changes. */
export function clearReferenceCache() {
  refCache.clear();
}

function clearSession() {
  csrfToken = null;
  mePromise = null;
  refCache.clear();
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly code?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * The CSRF token is returned by login and /api/me and kept in memory only.
 * It is not a credential by itself: the API also requires the HttpOnly session cookie.
 */
let csrfToken: string | null = null;

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

const cycleQuery = (cycleId?: string) => (cycleId ? `?cycleId=${encodeURIComponent(cycleId)}` : '');

function requestBody(body: unknown, isForm: boolean): BodyInit | undefined {
  if (body === undefined) return undefined;
  return isForm ? (body as FormData) : JSON.stringify(body);
}

async function send<T>(method: Method, path: string, body?: unknown, token = csrfToken): Promise<T> {
  const headers: Record<string, string> = {};
  // FormData bodies (evidence upload) must not get a Content-Type: the browser adds the multipart boundary.
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && token) headers['X-CSRF-Token'] = token;

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: requestBody(body, isForm),
  });

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    // non-JSON or empty body
  }
  if (res.status === 401 && path !== '/api/auth/login' && typeof window !== 'undefined') {
    // The session is gone (expired, signed out elsewhere, or the account was deactivated).
    // RoleGuard listens and moves the user to /login (soft navigation).
    clearSession();
    window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
  }
  if (!res.ok) {
    const p = (payload ?? {}) as { error?: unknown; code?: unknown };
    throw new ApiError(
      res.status,
      typeof p.error === 'string' ? p.error : 'Request failed',
      typeof p.code === 'string' ? p.code : undefined,
    );
  }
  return payload as T;
}

async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  if (method !== 'GET' && !csrfToken) {
    // e.g. after a page reload: obtain this session's CSRF token first.
    await api.getMe().catch(() => undefined);
  }
  let result: T;
  try {
    result = await send<T>(method, path, body);
  } catch (e) {
    if (method !== 'GET' && e instanceof ApiError && e.code === 'CSRF_INVALID') {
      clearSession();
      await api.getMe();
      result = await send<T>(method, path, body);
    } else {
      throw e;
    }
  }
  if (method !== 'GET') refCache.clear();
  return result;
}

function evidenceForm(file: File, meta: EvidenceUploadMeta) {
  const form = new FormData();
  form.set('file', file);
  for (const [k, v] of Object.entries(meta)) if (v !== undefined && v !== '') form.set(k, String(v));
  return form;
}

export const api = {
  // Bind retries to the freshly verified session. Never replay a queued write with
  // a replacement cookie's CSRF token if another tab switches accounts.
  async studentReplay(owner: string) {
    const { user, csrfToken: token } = await send<MeResponse>('GET', '/api/me');
    if (user.id !== owner || user.role !== 'STUDENT' || !token) throw new Error('Sign in as the original student to sync.');
    return {
      visit: (projectId: string, body: CreateFieldVisitInput) =>
        send<{ visit: FieldVisit }>('POST', `/api/projects/${encodeURIComponent(projectId)}/field-visits`, body, token),
      edit: (id: string, body: UpdateFieldVisitInput) =>
        send<{ visit: FieldVisit }>('PATCH', `/api/field-visits/${encodeURIComponent(id)}`, body, token),
      weekly: (body: WeeklyUpdateInput) => send<{ update: WeeklyUpdate }>('POST', '/api/weekly-updates', body, token),
      evidence: (id: string, file: File, meta: EvidenceUploadMeta) =>
        send<{ evidence: EvidenceItem }>('POST', `/api/field-visits/${encodeURIComponent(id)}/evidence`, evidenceForm(file, meta), token),
    };
  },
  async login(credentials: LoginInput) {
    mePromise = null;
    refCache.clear();
    const res = await send<LoginResponse>('POST', '/api/auth/login', credentials);
    csrfToken = res.csrfToken;
    return res;
  },
  async logout() {
    try {
      return await request<{ success: true }>('POST', '/api/auth/logout');
    } finally {
      clearSession();
    }
  },
  async listNotifications(opts: { cursor?: string | null; limit?: number } = {}) {
    const qs = new URLSearchParams();
    if (opts.limit) qs.set('limit', String(opts.limit));
    if (opts.cursor) qs.set('cursor', opts.cursor);
    const q = qs.toString();
    return request<NotificationPage>('GET', `/api/notifications${q ? `?${q}` : ''}`);
  },
  async getUnreadNotificationCount() {
    return request<{ unreadCount: number }>('GET', '/api/notifications/unread-count');
  },
  async markNotificationRead(id: string) {
    return request<{ id: string; unreadCount: number }>('POST', `/api/notifications/${encodeURIComponent(id)}/read`);
  },
  async bulkNotifications(action: 'read' | 'delete', ids: string[]) {
    return request<{ unreadCount: number }>('POST', '/api/notifications/bulk', { action, ids });
  },
  async markAllNotificationsRead() {
    return request<{ updated: number; unreadCount: number }>('POST', '/api/notifications/read-all');
  },
  getMe(): Promise<MeResponse> {
    // Callers in flight share one request; a settled answer is reused only briefly, so server-side changes
    // (an approval made by someone else, a role change) show up without a reload.
    if (mePromise && meSettledAt !== null && Date.now() - meSettledAt > ME_TTL_MS) mePromise = null;
    if (!mePromise) {
      meSettledAt = null;
      const p = send<MeResponse>('GET', '/api/me').then((res) => {
        csrfToken = res.csrfToken;
        if (mePromise === p) meSettledAt = Date.now();
        return res;
      });
      // A failed answer is never cached; the next caller asks again.
      p.catch(() => { if (mePromise === p) mePromise = null; });
      mePromise = p;
    }
    return mePromise;
  },

  getCycles: () => cachedGet<{ cycles: Cycle[]; currentCycleId: string | null }>('/api/cycles'),
  createCycle: (body: CreateCycleInput) => request<{ cycle: Cycle }>('POST', '/api/cycles', body),
  activateCycle: (id: string) => request<{ cycle: Cycle }>('POST', `/api/cycles/${encodeURIComponent(id)}/activate`, {}),
  getCycleAccess: () => request<CycleAccess>('GET', '/api/me/cycle-access'),
  requestEditAccess: (reason: string) => request<{ request: { id: string; status: EditAccessStatus } }>('POST', '/api/edit-access-requests', { reason }),
  cancelEditAccess: (id: string) => request<{ id: string; status: EditAccessStatus }>('POST', `/api/edit-access-requests/${encodeURIComponent(id)}/cancel`, {}),
  getEditAccessRequests: (status?: EditAccessStatus | 'DECIDED', before?: string) => {
    const qs = new URLSearchParams();
    if (status) qs.set('status', status);
    if (before) qs.set('before', before);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ requests: EditAccessRequestRow[]; pendingCount: number; nextCursor: string | null }>('GET', `/api/admin/edit-access-requests${suffix}`);
  },
  approveEditAccess: (id: string, durationMinutes: 15 | 30) =>
    request<{ id: string; status: EditAccessStatus; expiresAt: string }>('POST', `/api/admin/edit-access-requests/${encodeURIComponent(id)}/approve`, { durationMinutes }),
  rejectEditAccess: (id: string) =>
    request<{ id: string; status: EditAccessStatus }>('POST', `/api/admin/edit-access-requests/${encodeURIComponent(id)}/reject`, {}),

  getTeams: (scope: 'current' | 'past' = 'current') => request<{ teams: Team[] }>('GET', `/api/teams${scope === 'past' ? '?scope=past' : ''}`),
  getFacultyOverview: (scope: 'current' | 'past' = 'current') => request<FacultyOverview>('GET', `/api/faculty/overview${scope === 'past' ? '?scope=past' : ''}`),
  getTeamMonitoring: (id: string) => request<TeamMonitoring>('GET', `/api/teams/${encodeURIComponent(id)}/monitoring`),
  getTeam: (id: string) => request<TeamDetail>('GET', `/api/teams/${encodeURIComponent(id)}`),
  createTeam: (body: CreateTeamInput) => request<{ team: Team }>('POST', '/api/teams', body),
  updateTeam: (id: string, body: UpdateTeamInput) =>
    request<{ team: Team }>('PATCH', `/api/teams/${encodeURIComponent(id)}`, body),

  archiveTeam: (id: string) => request<{ id: string; archivedAt: string }>('POST', `/api/teams/${encodeURIComponent(id)}/archive`, {}),
  restoreTeam: (id: string) => request<{ id: string; archivedAt: null }>('POST', `/api/teams/${encodeURIComponent(id)}/restore`, {}),
  /** Only works for a team with no recorded work; otherwise 409 HAS_HISTORY. */
  deleteTeam: (id: string) => request<{ id: string; deleted: true }>('DELETE', `/api/teams/${encodeURIComponent(id)}`),
  getTeamOverview: (opts: { q?: string; cycleId?: string; page?: number; pageSize?: number; archived?: 'exclude' | 'include' | 'only' } = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts)) if (v !== undefined && v !== '') qs.set(k, String(v));
    const q = qs.toString();
    const suffix = q ? `?${q}` : '';
    return request<TeamOverviewPage>('GET', `/api/admin/teams${suffix}`);
  },
  /** Every team, fetched 100 at a time (the server's page-size cap). For pickers. */
  getAllTeamOverview: async (opts: { q?: string; cycleId?: string; archived?: 'exclude' | 'include' | 'only' } = {}) => {
    const first = await api.getTeamOverview({ ...opts, page: 1, pageSize: 100 });
    const pages = Math.ceil(first.total / first.pageSize);
    const teams = [...first.teams];
    // One page at a time: peak load must not depend on the number of teams.
    for (let page = 2; page <= pages; page++) {
      teams.push(...(await api.getTeamOverview({ ...opts, page, pageSize: 100 })).teams);
    }
    return teams;
  },
  addTeamMember: (teamId: string, studentId: string) =>
    request<unknown>('POST', `/api/teams/${encodeURIComponent(teamId)}/members`, { studentId }),
  removeTeamMember: (teamId: string, studentId: string) =>
    request<unknown>('DELETE', `/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(studentId)}`),
  moveTeamMember: (teamId: string, studentId: string, toTeamId: string) =>
    request<unknown>('POST', `/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(studentId)}/move`, { toTeamId }),
  createTeamChangeRequest: (body: { studentId: string; toTeamId: string; reason: string }) =>
    request<{ request: { id: string; status: TeamChangeStatus } }>('POST', '/api/faculty/team-change-requests', body),
  getChangeTargets: (teamId: string) =>
    request<{ teams: { id: string; name: string; fill: TeamFill }[] }>('GET', `/api/faculty/teams/${encodeURIComponent(teamId)}/change-targets`),
  getMyTeamChangeRequests: () => request<{ requests: TeamChangeRequestRow[] }>('GET', '/api/faculty/team-change-requests'),
  cancelTeamChangeRequest: (id: string) => request<unknown>('DELETE', `/api/faculty/team-change-requests/${encodeURIComponent(id)}`),
  getTeamChangeRequests: (status?: TeamChangeStatus) => {
    const suffix = status ? `?status=${status}` : '';
    return request<{ requests: TeamChangeRequestRow[]; pendingCount: number }>('GET', `/api/admin/team-change-requests${suffix}`);
  },
  approveTeamChangeRequest: (id: string, note?: string) =>
    request<unknown>('POST', `/api/admin/team-change-requests/${encodeURIComponent(id)}/approve`, note ? { note } : {}),
  rejectTeamChangeRequest: (id: string, note: string) =>
    request<unknown>('POST', `/api/admin/team-change-requests/${encodeURIComponent(id)}/reject`, { note }),
  createUser: (body: CreateUserInput) => request<CreatedUserResult>('POST', '/api/users', body),
  resendInvite: (id: string) => request<AccountLinkResult>('POST', `/api/users/${encodeURIComponent(id)}/invite`, {}),
  resetUserPassword: (id: string) => request<AccountLinkResult>('POST', `/api/users/${encodeURIComponent(id)}/reset-password`, {}),
  // Public, token-authenticated: they sign the user in, so they go through `send` (no session yet) and keep the CSRF token.
  async acceptInvite(body: { token: string; password: string }) {
    mePromise = null;
    refCache.clear();
    const res = await send<LoginResponse>('POST', '/api/auth/accept-invite', body);
    csrfToken = res.csrfToken;
    return res;
  },
  async resetPassword(body: { token: string; password: string }) {
    mePromise = null;
    refCache.clear();
    const res = await send<LoginResponse>('POST', '/api/auth/reset-password', body);
    csrfToken = res.csrfToken;
    return res;
  },

  bulkSetup: (body: BulkSetupBody, dryRun: boolean) => request<BulkResult>('POST', `/api/admin/teams/bulk?dryRun=${dryRun}`, body),

  getUsers: (opts: { q?: string; role?: string; status?: string; page?: number; pageSize?: number } = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts)) if (v !== undefined && v !== '') qs.set(k, String(v));
    const q = qs.toString();
    return request<AdminUserPage>('GET', `/api/users${q ? `?${q}` : ''}`);
  },
  /** Only works for an account with no recorded work; otherwise 409 HAS_HISTORY (deactivate instead). */
  deleteUser: (id: string) => request<{ id: string; deleted: true }>('DELETE', `/api/users/${encodeURIComponent(id)}`),
  setUserStatus: (id: string, body: UpdateUserStatusInput) =>
    request<{ user: { id: string; status: 'ACTIVE' | 'INACTIVE' }; revokedSessions: number }>('PATCH', `/api/users/${encodeURIComponent(id)}/status`, body),

  getStudents: () => cachedGet<{ students: StudentProfile[] }>('/api/students'),
  getSettings: () => request<TeamSizeSettings>('GET', '/api/admin/settings'),
  updateSettings: (body: TeamSizeSettings) => request<TeamSizeSettings>('PATCH', '/api/admin/settings', body),
  getClasses: (cycleId?: string) => request<{ classes: ClassRow[] }>('GET', `/api/admin/classes${cycleQuery(cycleId)}`),
  createClassGroup: (body: { cycleId?: string; className: string; name: string }) => request<{ group: ClassGroupRow }>('POST', '/api/admin/class-groups', body),
  renameClassGroup: (id: string, name: string) => request<{ group: ClassGroupRow }>('PATCH', `/api/admin/class-groups/${encodeURIComponent(id)}`, { name }),
  deleteClassGroup: (id: string) => request<{ deleted: boolean }>('DELETE', `/api/admin/class-groups/${encodeURIComponent(id)}`),
  setStudentGroup: (studentId: string, groupId: string | null) => request<{ studentId: string; groupId: string | null }>('PUT', `/api/admin/students/${encodeURIComponent(studentId)}/group`, { groupId }),
  setFacultyClassAssignments: (body: { cycleId?: string; facultyId: string; assignments: FacultyClassAssignmentInput[] }) =>
    request<{ facultyId: string; assignments: FacultyClassAssignmentInput[] }>('PUT', '/api/admin/faculty-class-assignments', body),
  getSuggestedFaculty: (teamId: string) => request<{ facultyIds: string[] }>('GET', `/api/admin/teams/${encodeURIComponent(teamId)}/suggested-faculty`),
  getFaculty: () => cachedGet<{ faculty: FacultyProfile[] }>('/api/faculty'),

  getWeeklyUpdates: (teamId: string) =>
    request<{ updates: WeeklyUpdate[]; reviews: FacultyReview[]; weeks: ProjectWeek[] }>('GET', `/api/teams/${encodeURIComponent(teamId)}/weekly-updates`),
  saveWeeklyUpdate: (body: WeeklyUpdateInput) => request<{ update: WeeklyUpdate }>('POST', '/api/weekly-updates', body),
  reviewWeeklyUpdate: (id: string, body: FacultyReviewInput) =>
    request<{ review: FacultyReview }>('POST', `/api/weekly-updates/${encodeURIComponent(id)}/review`, body),

  createProject: (body: CreateProjectInput) => request<{ project: Project }>('POST', '/api/projects', body),
  updateProject: (id: string, body: UpdateProjectInput) =>
    request<{ project: Project }>('PATCH', `/api/projects/${encodeURIComponent(id)}`, body),
  updateProjectStatus: (id: string, body: UpdateProjectStatusInput) =>
    request<{ project: Project }>('PATCH', `/api/projects/${encodeURIComponent(id)}/status`, body),

  upsertCommunity: (projectId: string, body: UpsertCommunityInput) =>
    request<{ community: Community }>('PUT', `/api/projects/${encodeURIComponent(projectId)}/community`, body),

  getFieldVisits: (projectId: string) =>
    request<{ visits: FieldVisit[] }>('GET', `/api/projects/${encodeURIComponent(projectId)}/field-visits`),
  createFieldVisit: (projectId: string, body: CreateFieldVisitInput) =>
    request<{ visit: Omit<FieldVisit, 'evidence' | 'createdByName'> }>('POST', `/api/projects/${encodeURIComponent(projectId)}/field-visits`, body),
  getFieldVisit: (id: string) => request<FieldVisitDetail>('GET', `/api/field-visits/${encodeURIComponent(id)}`),
  updateFieldVisit: (id: string, body: UpdateFieldVisitInput) =>
    request<{ visit: FieldVisit }>('PATCH', `/api/field-visits/${encodeURIComponent(id)}`, body),

  uploadEvidence(visitId: string, file: File, meta: EvidenceUploadMeta = {}) {
    const form = evidenceForm(file, meta);
    return request<{ evidence: EvidenceItem }>('POST', `/api/field-visits/${encodeURIComponent(visitId)}/evidence`, form);
  },
  deleteEvidence: (id: string) => request<{ success: true }>('DELETE', `/api/evidence/${encodeURIComponent(id)}`),
  createReportJob: (body: CreateReportInput) => request<{ job: ReportJob }>('POST', '/api/reports/jobs', body),
  getReportJob: (id: string) => request<{ job: ReportJob }>('GET', `/api/reports/jobs/${encodeURIComponent(id)}`),
  getReport: (id: string) => request<{ report: ReportMeta }>('GET', `/api/reports/${encodeURIComponent(id)}`),
  listReports: (teamId?: string) => request<{ reports: ReportMeta[] }>('GET', teamId ? `/api/reports?teamId=${encodeURIComponent(teamId)}` : '/api/reports'),
  /** Report artifacts are authorized per request (session cookie), so they are fetched, not linked. */
  async fetchReportFile(id: string, format: ReportFormat): Promise<Blob> {
    const res = await fetch(`${API_URL}/api/reports/${encodeURIComponent(id)}/file?format=${format}`, { credentials: 'include' });
    if (res.status === 401 && typeof window !== 'undefined') {
      clearSession();
      window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
    }
    if (!res.ok) {
      const p = (await res.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
      throw new ApiError(res.status, typeof p.error === 'string' ? p.error : 'Request failed', typeof p.code === 'string' ? p.code : undefined);
    }
    return res.blob();
  },
  /** Evidence bytes are authorized per request (session cookie), so they are fetched, not linked. */
  async fetchEvidenceFile(id: string): Promise<Blob> {
    const res = await fetch(`${API_URL}/api/evidence/${encodeURIComponent(id)}/file`, { credentials: 'include' });
    if (res.status === 401 && typeof window !== 'undefined') {
      clearSession();
      window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
    }
    if (!res.ok) {
      const p = (await res.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
      throw new ApiError(res.status, typeof p.error === 'string' ? p.error : 'Request failed', typeof p.code === 'string' ? p.code : undefined);
    }
    return res.blob();
  },
};
