import type {
  CreateCycleInput, CreateTeamInput, UpdateTeamInput, WeeklyUpdateInput,
  FacultyReviewInput, CreateProjectInput, UpdateProjectInput, UpdateProjectStatusInput, UpdateUserStatusInput, LoginInput,
} from '@service-learning/validation';
import { API_URL } from './config';
import type {
  AdminUser, Cycle, FacultyProfile, FacultyReview, LoginResponse, MeResponse, Project, ReportingPeriod,
  StudentProfile, Team, TeamDetail, WeeklyUpdate,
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
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body === undefined ? undefined : JSON.stringify(body),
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
  async getMe() {
    const res = await send<MeResponse>('GET', '/api/me');
    csrfToken = res.csrfToken;
    return res;
  },

  getCycles: () => request<{ cycles: Cycle[] }>('GET', '/api/cycles'),
  createCycle: (body: CreateCycleInput) => request<{ cycle: Cycle }>('POST', '/api/cycles', body),

  getTeams: () => request<{ teams: Team[] }>('GET', '/api/teams'),
  getTeam: (id: string) => request<TeamDetail>('GET', `/api/teams/${encodeURIComponent(id)}`),
  createTeam: (body: CreateTeamInput) => request<{ team: Team }>('POST', '/api/teams', body),
  updateTeam: (id: string, body: UpdateTeamInput) =>
    request<{ team: Team }>('PATCH', `/api/teams/${encodeURIComponent(id)}`, body),

  getUsers: () => request<{ users: AdminUser[] }>('GET', '/api/users'),
  setUserStatus: (id: string, body: UpdateUserStatusInput) =>
    request<{ user: { id: string; status: 'ACTIVE' | 'INACTIVE' }; revokedSessions: number }>('PATCH', `/api/users/${encodeURIComponent(id)}/status`, body),

  getStudents: () => request<{ students: StudentProfile[] }>('GET', '/api/students'),
  getFaculty: () => request<{ faculty: FacultyProfile[] }>('GET', '/api/faculty'),

  getReportingPeriods: () => request<{ periods: ReportingPeriod[] }>('GET', '/api/reporting-periods'),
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
};
