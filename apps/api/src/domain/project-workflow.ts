/**
 * Project lifecycle: the single authoritative definition of which status changes exist and who may
 * request them. Pure and deterministic — no HTTP, no database. Resource relationships (team
 * membership / faculty assignment) are resolved by the caller and passed in as `related`.
 */
export const PROJECT_STATUSES = ['PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export type ActorRole = 'STUDENT' | 'FACULTY' | 'ADMIN';

interface TransitionRule {
  from: ProjectStatus;
  to: ProjectStatus;
  roles: readonly ActorRole[];
  /** A non-empty comment must accompany the transition (shown to the team). */
  commentRequired?: boolean;
}

/**
 * The state machine. Faculty must be assigned to the team; ADMIN follows the same rules (no override)
 * and needs no assignment because admins oversee every team. Students act only as members of the team.
 *
 *   PROPOSED --approve--> APPROVED --start--> IN_PROGRESS --complete--> COMPLETED (terminal)
 *   PROPOSED --reject---> REJECTED --resubmit (student)--> PROPOSED
 */
export const PROJECT_TRANSITIONS: readonly TransitionRule[] = [
  { from: 'PROPOSED', to: 'APPROVED', roles: ['FACULTY', 'ADMIN'] },
  { from: 'PROPOSED', to: 'REJECTED', roles: ['FACULTY', 'ADMIN'], commentRequired: true },
  { from: 'REJECTED', to: 'PROPOSED', roles: ['STUDENT'] },
  { from: 'APPROVED', to: 'IN_PROGRESS', roles: ['FACULTY', 'ADMIN'] },
  { from: 'IN_PROGRESS', to: 'COMPLETED', roles: ['FACULTY', 'ADMIN'] },
];

export type TransitionErrorCode =
  | 'TRANSITION_FORBIDDEN_FOR_ROLE'
  | 'INVALID_PROJECT_TRANSITION'
  | 'COMMENT_REQUIRED';

export type TransitionDecision =
  | { ok: true }
  | { ok: false; code: TransitionErrorCode; http: 400 | 403 | 409; message: string };

export interface TransitionRequest {
  actor: { role: ActorRole; related: boolean };
  project: { status: ProjectStatus };
  targetStatus: ProjectStatus;
  comment?: string | null;
}

export function canTransition({ actor, project, targetStatus, comment }: TransitionRequest): TransitionDecision {
  const toTarget = PROJECT_TRANSITIONS.filter((r) => r.to === targetStatus);

  // 1. Could this role ever request this target? (student -> APPROVED, faculty -> PROPOSED, ...)
  // 2. Is the actor related to the project's team? (admins are not required to be.)
  if (!toTarget.some((r) => r.roles.includes(actor.role)) || (actor.role !== 'ADMIN' && !actor.related)) {
    return { ok: false, code: 'TRANSITION_FORBIDDEN_FOR_ROLE', http: 403, message: 'Forbidden' };
  }

  // 3. Is the move legal from the project's *current* state?
  const rule = toTarget.find((r) => r.from === project.status && r.roles.includes(actor.role));
  if (!rule) {
    return {
      ok: false,
      code: 'INVALID_PROJECT_TRANSITION',
      http: 409,
      message: `A ${project.status} project cannot move to ${targetStatus}`,
    };
  }

  // 4. Business conditions.
  if (rule.commentRequired && !comment?.trim()) {
    return { ok: false, code: 'COMMENT_REQUIRED', http: 400, message: 'A comment is required for this transition' };
  }
  return { ok: true };
}

/** Targets this actor could request right now (used to tell the UI which actions to offer). */
export function availableTransitions(actor: { role: ActorRole; related: boolean }, status: ProjectStatus): ProjectStatus[] {
  if (actor.role !== 'ADMIN' && !actor.related) return [];
  return PROJECT_TRANSITIONS.filter((r) => r.from === status && r.roles.includes(actor.role)).map((r) => r.to);
}

/** Project metadata (title/description) may be edited by the team only while the project is REJECTED. */
export function canEditProjectMetadata(status: ProjectStatus): boolean {
  return status === 'REJECTED';
}
