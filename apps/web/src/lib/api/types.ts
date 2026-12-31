// Browser-safe shapes of API responses. Hand-written on purpose: the frontend must not
// import anything from the API implementation.
export type Role = 'STUDENT' | 'FACULTY' | 'ADMIN';

export interface StudentProfile {
  id: string;
  userId: string;
  rollNumber: string;
  name: string;
  section: string | null;
  /** The team this student is in; only the admin student list sends it (null when unplaced). */
  teamId?: string | null;
}

export interface FacultyProfile {
  id: string;
  /** Account status; sent by the faculty list only. */
  status?: 'ACTIVE' | 'INACTIVE';
  userId: string;
  employeeId: string;
  name: string;
  department: string;
}

export interface AdminUser {
  id: string;
  email: string;
  role: Role;
  status: 'ACTIVE' | 'INACTIVE';
  name: string | null;
  invited: boolean;
}

export interface AdminUserPage {
  users: AdminUser[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface SessionUser {
  id: string;
  email: string;
  role: Role;
  profile?: StudentProfile | FacultyProfile | null;
  /** Students only: their team's project status, or null when there is no project yet. */
  projectStatus?: ProjectStatus | null;
  /** Students only: their team, so pages can skip the /api/teams lookup. */
  teamId?: string | null;
}

export interface MeResponse {
  user: SessionUser;
  csrfToken: string;
}

export interface LoginResponse {
  user: { id: string; email: string; role: Role };
  csrfToken: string;
}

export interface Cycle {
  id: string;
  name: string;
  academicYear: string;
  department: string;
  startDate: string;
  endDate: string;
  status: 'DRAFT' | 'ACTIVE' | 'COMPLETED';
}

/** Where a student's own cycle stands: read-only unless it is the current one or an edit window is live. */
export interface CycleAccess {
  teamId: string | null;
  cycleId: string | null;
  cycleName: string | null;
  isCurrent: boolean;
  canEdit: boolean;
  editWindow: { requestId: string; expiresAt: string } | null;
  pendingRequest: { id: string; reason: string; createdAt: string } | null;
}

export type EditAccessStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface EditAccessRequestRow {
  id: string;
  status: EditAccessStatus;
  reason: string;
  durationMinutes: number | null;
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string | null;
  live: boolean;
  student: { name: string; registerNumber: string | null };
  cycleName: string | null;
  teamName: string | null;
}

export interface Team {
  id: string;
  cycleId: string;
  name: string;
  leaderId: string | null;
  createdAt: string;
  /** Set when an admin archived the team; archived teams are read-only and hidden from lists. */
  archivedAt?: string | null;
}

export type ProjectStatus = 'PROPOSED' | 'APPROVED' | 'IN_PROGRESS' | 'COMPLETED' | 'REJECTED';

export interface Project {
  id: string;
  teamId: string;
  title: string;
  description: string;
  status: ProjectStatus;
  feedback: string | null;
}

export interface Community {
  id: string;
  projectId: string;
  name: string;
  contactInfo: string | null;
  location: string | null;
}

export interface TeamDetail {
  team: Team;
  members: StudentProfile[];
  faculty: FacultyProfile[];
  project: Project | null;
  community: Community | null;
  /** Workflow actions the server will currently accept from this user (the server still enforces them). */
  availableTransitions?: ProjectStatus[];
  /** UI convenience only; the field-work routes enforce the same rules. */
  fieldWork?: FieldWorkFlags;
  /** Size against the team limits. */
  fill?: TeamOverviewRow['fill'];
}

/** A week of a project, counted from its start (rolling 7 days). `end` is when a submission starts counting as late. */
export interface ProjectWeek {
  weekNumber: number;
  start: string;
  end: string;
  /** Set by the server for the active week of an ongoing project. */
  current?: boolean;
}

export type WeeklyUpdateStatus = 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION';

export interface WeeklyUpdate {
  id: string;
  teamId: string;
  weekNumber: number;
  /** Computed by the server: submitted after the week ended. */
  isLate?: boolean;
  submittedById: string | null;
  summary: string;
  workCompleted: string;
  challenges: string | null;
  nextSteps: string;
  status: WeeklyUpdateStatus;
  submittedAt: string | null;
  updatedAt: string;
}

export interface FacultyReview {
  id: string;
  weeklyUpdateId: string;
  facultyId: string;
  remarks: string;
  createdAt: string;
}

export interface FieldWorkFlags {
  canRecordVisits: boolean;
  canEditCommunity: boolean;
}

export type EvidenceType = 'PHOTO' | 'DOCUMENT' | 'VIDEO' | 'AUDIO';
export type LocationSource = 'DEVICE' | 'MANUAL';

/** Evidence metadata. Location and capture time are reported by the uploader and are not verified. */
export interface EvidenceItem {
  id: string;
  visitId: string;
  uploadedById: string;
  type: EvidenceType;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  caption: string | null;
  capturedAt: string | null;
  latitude: number | null;
  longitude: number | null;
  locationSource: LocationSource | null;
  createdAt: string;
}

export interface FieldVisit {
  id: string;
  projectId: string;
  createdById: string;
  createdByName: string | null;
  visitedAt: string;
  title: string;
  purpose: string;
  outcome: string | null;
  createdAt: string;
  updatedAt: string;
  evidence: EvidenceItem[];
}

export interface FieldVisitDetail {
  visit: FieldVisit;
  project: { id: string; teamId: string; title: string; status: ProjectStatus };
  community: Community | null;
  canRecord: boolean;
}

export interface EvidenceUploadMeta {
  clientId?: string;
  caption?: string;
  capturedAt?: string;
  latitude?: number;
  longitude?: number;
  locationSource?: LocationSource;
}

// ---- Faculty monitoring read model (GET /api/teams/:id/monitoring) ----
export type WeeklyProgress = 'NOT_STARTED' | 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION' | 'MISSING';

export type AttentionCode =
  | 'NO_PROJECT' | 'PROJECT_AWAITING_DECISION' | 'PROJECT_AWAITING_START' | 'COMMUNITY_MISSING'
  | 'WEEKLY_UPDATE_MISSING' | 'WEEKLY_UPDATE_UNREVIEWED' | 'WEEKLY_REVISION_OUTSTANDING';

export interface AttentionItem {
  code: AttentionCode;
  message: string;
  weekNumber?: number;
  weeklyUpdateId?: string;
  since?: string;
}

export interface MonitoringWeeklyRow {
  week: ProjectWeek;
  progress: WeeklyProgress;
  /** Filed after the week ended. */
  late: boolean;
  /** Drafts carry no content: they are the team's private working copy. */
  update: { id: string; status: WeeklyUpdateStatus; submittedAt: string | null; updatedAt: string; summary?: string; workCompleted?: string; challenges?: string | null; nextSteps?: string } | null;
  review: { remarks: string; reviewedAt: string; reviewerName: string } | null;
}

export interface TeamMonitoring {
  generatedAt: string;
  team: { id: string; name: string; leaderId: string | null; createdAt: string; cycle: { id: string; name: string; academicYear: string } | null };
  members: { id: string; name: string; rollNumber: string; className: string | null; isLeader: boolean }[];
  faculty: { id: string; name: string; department: string }[];
  project: (Project & { createdAt: string; updatedAt: string; history: { fromStatus: ProjectStatus | null; toStatus: ProjectStatus; comment: string | null; createdAt: string }[] }) | null;
  community: Community | null;
  availableTransitions: ProjectStatus[];
  weekly: {
    summary: { expected: number; submitted: number; reviewed: number; needsRevision: number; missing: number; draft: number; notStarted: number };
    weeks: MonitoringWeeklyRow[];
  };
  fieldWork: { visitCount: number; evidenceCount: number; lastVisitAt: string | null; recentVisits: FieldVisit[] };
  attention: AttentionItem[];
  recentActivity: { type: string; at: string; label: string }[];
}

// ---- Faculty-wide overview (GET /api/faculty/overview) ----
export interface FacultyOverviewTeam {
  teamId: string;
  name: string;
  cycle: { id: string; name: string } | null;
  project: { id: string; title: string; status: ProjectStatus } | null;
  hasCommunity: boolean;
  weekly: { expected: number; submitted: number; reviewed: number; needsRevision: number; missing: number; draft: number; notStarted: number };
  pendingReviews: number;
  attention: AttentionItem[];
  lastActivityAt: string | null;
}

export interface FacultyOverview {
  generatedAt: string;
  summary: {
    totalTeams: number; activeProjects: number; teamsWithoutActiveProject: number; awaitingProjectDecision: number; setupIncomplete: number;
    pendingReviews: number; teamsWithPendingReviews: number; teamsNeedingRevisionFollowUp: number; teamsNeedingAttention: number;
  };
  teams: FacultyOverviewTeam[];
  attention: (AttentionItem & { teamId: string; teamName: string; projectTitle: string | null })[];
}

// ---- Project report exports ----
export type ReportFormat = 'PDF' | 'PPTX';
export type ReportJobStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
export interface ReportJob {
  id: string;
  status: ReportJobStatus;
  reportId: string | null;
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
}
export interface ReportMeta {
  id: string;
  reportType: 'TEAM' | 'FACULTY';
  scope: { kind: 'TEAM'; teamId: string; teamName: string; cycleId: string; cycleName: string | null } | { kind: 'FACULTY'; facultyId: string | null; facultyName: string | null };
  generatedAt: string;
  generatedBy: { role: 'STUDENT' | 'FACULTY' | 'ADMIN'; name: string };
  dataCutoff: string;
  schemaVersion: number;
  rendererVersion: number;
  artifacts: { format: ReportFormat; mimeType: string; sizeBytes: number; contentSha256: string }[];
}

// ---- Notifications (GET /api/notifications, WebSocket /api/notifications/stream) ----
export type NotificationType =
  | 'PROJECT_SUBMITTED' | 'PROJECT_APPROVED' | 'PROJECT_REJECTED' | 'PROJECT_STARTED'
  | 'WEEKLY_UPDATE_SUBMITTED' | 'WEEKLY_UPDATE_REVIEWED' | 'WEEKLY_UPDATE_REVISION_REQUESTED' | 'WEEKLY_UPDATE_RESUBMITTED'
  | 'FIELD_VISIT_RECORDED' | 'EVIDENCE_UPLOADED' | 'EVIDENCE_DELETED' | 'COMMUNITY_ADDED' | 'COMMUNITY_UPDATED'
  | 'TEAM_CHANGE_APPROVED' | 'TEAM_CHANGE_REJECTED'
  | 'EDIT_ACCESS_REQUESTED' | 'EDIT_ACCESS_APPROVED' | 'EDIT_ACCESS_REJECTED';
export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  actorUserId: string;
  actorDisplayName: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  readAt: string | null;
}
export interface NotificationPage { notifications: NotificationItem[]; nextCursor: string | null }

export type BulkFacultyChoice = { facultyId: string } | { email: string; name: string }
export type BulkGroupChoice = { groupId: string } | { className: string; name: string }
export interface BulkSetupBody {
  cycleId?: string;
  faculty: BulkFacultyChoice;
  group: BulkGroupChoice;
  teams: { name: string; students: { registerNumber: string; name?: string; email?: string }[] }[];
}

export interface BulkInviteInfo { sent: boolean; link: string; error?: string }
export interface BulkRowResult {
  registerNumber: string;
  status: 'CREATED_USER' | 'REUSED' | 'ERROR' | 'SKIPPED';
  code?: string;
  message?: string;
  email?: string;
  invite?: BulkInviteInfo;
}
export interface BulkTeamResult {
  name: string;
  status: 'OK' | 'SKIPPED';
  teamCreated: boolean;
  faculty?: { email: string; status: 'CREATED_USER' | 'REUSED' | 'ERROR' | 'SKIPPED'; message?: string; invite?: BulkInviteInfo };
  errors: { code: string; message: string }[];
  rows: BulkRowResult[];
  fill?: { size: number; min: number; max: number; incomplete: boolean; full: boolean; overLimit: boolean };
}
export interface BulkResult {
  dryRun: boolean;
  summary: { teamsOk: number; teamsSkipped: number; usersCreated: number; studentsPlaced: number; rowErrors: number; invitesSent: number; invitesNotSent: number };
  teams: BulkTeamResult[];
}

export interface TeamFill { size: number; min: number; max: number; incomplete: boolean; full: boolean; overLimit: boolean }
export interface TeamOverviewMember { studentId: string; name: string; registerNumber: string; className: string | null; isLeader: boolean }
export interface TeamOverviewRow {
  id: string;
  name: string;
  cycleId: string;
  cycleName: string;
  cycleStatus: string;
  leaderId: string | null;
  members: TeamOverviewMember[];
  faculty: { facultyId: string; name: string }[];
  projectStatus: ProjectStatus | null;
  fill: TeamFill;
  pendingRequest: boolean;
  archivedAt?: string | null;
}
export interface TeamOverviewPage {
  teams: TeamOverviewRow[];
  total: number;
  page: number;
  pageSize: number;
  settings: { minTeamSize: number; maxTeamSize: number };
}
export interface CreatedUserResult {
  user: { id: string; email: string; role: Role; name: string; teamId?: string };
  emailSent: boolean;
  emailError?: string;
  inviteLink: string;
}

export interface AccountLinkResult {
  emailSent: boolean;
  emailError?: string;
  link: string;
  purpose: 'INVITE' | 'RESET';
}

export type TeamChangeStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export interface TeamChangeRequestRow {
  id: string;
  status: TeamChangeStatus;
  reason: string;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
  student: { id: string; name: string; registerNumber: string; className: string | null };
  fromTeam: { id: string; name: string };
  toTeam: { id: string; name: string; fill: TeamFill };
  requestedBy: { userId: string; name: string };
}

export interface TeamSizeSettings { minTeamSize: number; maxTeamSize: number }
export interface ClassGroupRow { id: string; name: string; studentCount: number }
export interface ClassStudentRow { id: string; name: string; rollNumber: string; groupId: string | null; teamId: string; teamName: string }
export interface ClassFacultyRow { assignmentId: string; facultyId: string; name: string; groupId: string | null }
export interface ClassRow { className: string; studentCount: number; groups: ClassGroupRow[]; faculty: ClassFacultyRow[]; students: ClassStudentRow[] }
export interface FacultyClassAssignmentInput { className: string; groupId: string | null }
