import type {
  CreateCycleInput, CreateReportingPeriodInput, CreateTeamInput, UpdateTeamInput, WeeklyUpdateInput,
  FacultyReviewInput, CreateProjectInput, UpdateProjectInput, UpdateProjectStatusInput, UpdateUserStatusInput, LoginInput,
  UpsertCommunityInput, CreateUserInput, CreateFieldVisitInput, UpdateFieldVisitInput, CreateReportInput,
} from '@service-learning/validation';
import { API_URL } from './config';
import type {
  AdminUser, AdminUserPage, Cycle, FacultyProfile, FacultyReview, LoginResponse, MeResponse, Project, ReportingPeriod,
  StudentProfile, Team, TeamDetail, TeamMonitoring, FacultyOverview, WeeklyUpdate, Community, FieldVisit, FieldVisitDetail, EvidenceItem, EvidenceUploadMeta, ReportMeta, ReportFormat, ReportJob, NotificationPage, BulkResult, TeamOverviewPage, CreatedUserResult, AccountLinkResult,
  TeamChangeRequestRow, TeamChangeStatus, TeamFill,
  TeamSizeSettings, ClassRow, ClassGroupRow, FacultyClassAssignmentInput,
} from './types';

/** Fired when the API answers 401 to an authenticated request. */
export const SESSION_ENDED_EVENT = 'sl:session-ended';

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

async function send<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  // FormData bodies (evidence upload) must not get a Content-Type: the browser adds the multipart boundary.
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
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
    csrfToken = null;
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
  try {
    return await send<T>(method, path, body);
  } catch (e) {
    if (method !== 'GET' && e instanceof ApiError && e.code === 'CSRF_INVALID') {
      csrfToken = null;
      await api.getMe();
      return send<T>(method, path, body);
    }
    throw e;
  }
}

export const api = {
  async login(credentials: LoginInput) {
    const res = await send<LoginResponse>('POST', '/api/auth/login', credentials);
    csrfToken = res.csrfToken;
    return res;
  },
  async logout() {
    try {
      return await request<{ success: true }>('POST', '/api/auth/logout');
    } finally {
      csrfToken = null;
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
  async markAllNotificationsRead() {
    return request<{ updated: number; unreadCount: number }>('POST', '/api/notifications/read-all');
  },
  async getMe() {
    const res = await send<MeResponse>('GET', '/api/me');
    csrfToken = res.csrfToken;
    return res;
  },

  getCycles: () => request<{ cycles: Cycle[] }>('GET', '/api/cycles'),
  createCycle: (body: CreateCycleInput) => request<{ cycle: Cycle }>('POST', '/api/cycles', body),

  getTeams: () => request<{ teams: Team[] }>('GET', '/api/teams'),
  getFacultyOverview: () => request<FacultyOverview>('GET', '/api/faculty/overview'),
  getTeamMonitoring: (id: string) => request<TeamMonitoring>('GET', `/api/teams/${encodeURIComponent(id)}/monitoring`),
  getTeam: (id: string) => request<TeamDetail>('GET', `/api/teams/${encodeURIComponent(id)}`),
  createTeam: (body: CreateTeamInput) => request<{ team: Team }>('POST', '/api/teams', body),
  updateTeam: (id: string, body: UpdateTeamInput) =>
    request<{ team: Team }>('PATCH', `/api/teams/${encodeURIComponent(id)}`, body),

  getTeamOverview: (opts: { q?: string; cycleId?: string; page?: number; pageSize?: number } = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts)) if (v !== undefined && v !== '') qs.set(k, String(v));
    const q = qs.toString();
    return request<TeamOverviewPage>('GET', `/api/admin/teams${q ? `?${q}` : ''}`);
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
  getTeamChangeRequests: (status?: TeamChangeStatus) =>
    request<{ requests: TeamChangeRequestRow[]; pendingCount: number }>('GET', `/api/admin/team-change-requests${status ? `?status=${status}` : ''}`),
  approveTeamChangeRequest: (id: string, note?: string) =>
    request<unknown>('POST', `/api/admin/team-change-requests/${encodeURIComponent(id)}/approve`, note ? { note } : {}),
  rejectTeamChangeRequest: (id: string, note: string) =>
    request<unknown>('POST', `/api/admin/team-change-requests/${encodeURIComponent(id)}/reject`, { note }),
  createUser: (body: CreateUserInput) => request<CreatedUserResult>('POST', '/api/users', body),
  resendInvite: (id: string) => request<AccountLinkResult>('POST', `/api/users/${encodeURIComponent(id)}/invite`, {}),
  resetUserPassword: (id: string) => request<AccountLinkResult>('POST', `/api/users/${encodeURIComponent(id)}/reset-password`, {}),
  // Public, token-authenticated: they sign the user in, so they go through `send` (no session yet) and keep the CSRF token.
  async acceptInvite(body: { token: string; password: string }) {
    const res = await send<LoginResponse>('POST', '/api/auth/accept-invite', body);
    csrfToken = res.csrfToken;
    return res;
  },
  async resetPassword(body: { token: string; password: string }) {
    const res = await send<LoginResponse>('POST', '/api/auth/reset-password', body);
    csrfToken = res.csrfToken;
    return res;
  },

  bulkSetup: (body: unknown, dryRun: boolean) => request<BulkResult>('POST', `/api/admin/teams/bulk?dryRun=${dryRun}`, body),

  getUsers: (opts: { q?: string; role?: string; status?: string; page?: number; pageSize?: number } = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(opts)) if (v !== undefined && v !== '') qs.set(k, String(v));
    const q = qs.toString();
    return request<AdminUserPage>('GET', `/api/users${q ? `?${q}` : ''}`);
  },
  setUserStatus: (id: string, body: UpdateUserStatusInput) =>
    request<{ user: { id: string; status: 'ACTIVE' | 'INACTIVE' }; revokedSessions: number }>('PATCH', `/api/users/${encodeURIComponent(id)}/status`, body),

  getStudents: () => request<{ students: StudentProfile[] }>('GET', '/api/students'),
  getSettings: () => request<TeamSizeSettings>('GET', '/api/admin/settings'),
  updateSettings: (body: TeamSizeSettings) => request<TeamSizeSettings>('PATCH', '/api/admin/settings', body),
  getClasses: (cycleId: string) => request<{ classes: ClassRow[] }>('GET', `/api/admin/classes?cycleId=${encodeURIComponent(cycleId)}`),
  createClassGroup: (body: { cycleId: string; className: string; name: string }) => request<{ group: ClassGroupRow }>('POST', '/api/admin/class-groups', body),
  renameClassGroup: (id: string, name: string) => request<{ group: ClassGroupRow }>('PATCH', `/api/admin/class-groups/${encodeURIComponent(id)}`, { name }),
  deleteClassGroup: (id: string) => request<{ deleted: boolean }>('DELETE', `/api/admin/class-groups/${encodeURIComponent(id)}`),
  setStudentGroup: (studentId: string, groupId: string | null) => request<{ studentId: string; groupId: string | null }>('PUT', `/api/admin/students/${encodeURIComponent(studentId)}/group`, { groupId }),
  setFacultyClassAssignments: (body: { cycleId: string; facultyId: string; assignments: FacultyClassAssignmentInput[] }) =>
    request<{ facultyId: string; assignments: FacultyClassAssignmentInput[] }>('PUT', '/api/admin/faculty-class-assignments', body),
  getSuggestedFaculty: (teamId: string) => request<{ facultyIds: string[] }>('GET', `/api/admin/teams/${encodeURIComponent(teamId)}/suggested-faculty`),
  getFaculty: () => request<{ faculty: FacultyProfile[] }>('GET', '/api/faculty'),

  getReportingPeriods: () => request<{ periods: ReportingPeriod[] }>('GET', '/api/reporting-periods'),
  createReportingPeriod: (body: CreateReportingPeriodInput) => request<{ period: ReportingPeriod }>('POST', '/api/reporting-periods', body),
  getWeeklyUpdates: (teamId: string) =>
    request<{ updates: WeeklyUpdate[]; reviews: FacultyReview[] }>('GET', `/api/teams/${encodeURIComponent(teamId)}/weekly-updates`),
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
    const form = new FormData();
    form.set('file', file);
    for (const [k, v] of Object.entries(meta)) if (v !== undefined && v !== '') form.set(k, String(v));
    return request<{ evidence: EvidenceItem }>('POST', `/api/field-visits/${encodeURIComponent(visitId)}/evidence`, form);
  },
  deleteEvidence: (id: string) => request<{ success: true }>('DELETE', `/api/evidence/${encodeURIComponent(id)}`),
  createReportJob: (body: CreateReportInput) => request<{ job: ReportJob }>('POST', '/api/reports/jobs', body),
  getReportJob: (id: string) => request<{ job: ReportJob }>('GET', `/api/reports/jobs/${encodeURIComponent(id)}`),
  getReport: (id: string) => request<{ report: ReportMeta }>('GET', `/api/reports/${encodeURIComponent(id)}`),
  /** Report artifacts are authorized per request (session cookie), so they are fetched, not linked. */
  async fetchReportFile(id: string, format: ReportFormat): Promise<Blob> {
    const res = await fetch(`${API_URL}/api/reports/${encodeURIComponent(id)}/file?format=${format}`, { credentials: 'include' });
    if (res.status === 401 && typeof window !== 'undefined') {
      csrfToken = null;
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
      csrfToken = null;
      window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
    }
    if (!res.ok) {
      const p = (await res.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
      throw new ApiError(res.status, typeof p.error === 'string' ? p.error : 'Request failed', typeof p.code === 'string' ? p.code : undefined);
    }
    return res.blob();
  },
};
