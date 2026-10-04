// Browser-safe shapes of API responses. Hand-written on purpose: the frontend must not
// import anything from the API implementation.
export type Role = 'STUDENT' | 'FACULTY' | 'ADMIN';

export interface StudentProfile {
  id: string;
  userId: string;
  rollNumber: string;
  name: string;
  programme: string;
  department: string;
  section: string | null;
}

export interface FacultyProfile {
  id: string;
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
}

export interface SessionUser {
  id: string;
  email: string;
  role: Role;
  profile?: StudentProfile | FacultyProfile | null;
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

export interface Team {
  id: string;
  cycleId: string;
  name: string;
  leaderId: string | null;
  createdAt: string;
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
}

export interface ReportingPeriod {
  id: string;
  cycleId: string;
  weekNumber: string;
  startDate: string;
  endDate: string;
  status: 'DRAFT' | 'OPEN' | 'CLOSED';
}

export type WeeklyUpdateStatus = 'DRAFT' | 'SUBMITTED' | 'REVIEWED' | 'NEEDS_REVISION';

export interface WeeklyUpdate {
  id: string;
  teamId: string;
  reportingPeriodId: string;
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

export type EvidenceType = 'PHOTO' | 'DOCUMENT';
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
  caption?: string;
  capturedAt?: string;
  latitude?: number;
  longitude?: number;
  locationSource?: LocationSource;
}
