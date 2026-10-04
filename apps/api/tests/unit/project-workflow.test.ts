import { describe, it, expect } from 'vitest';
import { canTransition, availableTransitions, canEditProjectMetadata, PROJECT_STATUSES, type ActorRole } from '../../src/domain/project-workflow';

const decide = (role: ActorRole, from: (typeof PROJECT_STATUSES)[number], to: (typeof PROJECT_STATUSES)[number], related = true, comment?: string) =>
  canTransition({ actor: { role, related }, project: { status: from }, targetStatus: to, comment });

describe('canTransition (pure domain rule)', () => {
  it('is deterministic and side-effect free', () => {
    expect(decide('FACULTY', 'PROPOSED', 'APPROVED')).toEqual(decide('FACULTY', 'PROPOSED', 'APPROVED'));
  });

  it('allows exactly the documented transitions', () => {
    expect(decide('FACULTY', 'PROPOSED', 'APPROVED').ok).toBe(true);
    expect(decide('ADMIN', 'PROPOSED', 'REJECTED', false, 'why').ok).toBe(true);
    expect(decide('FACULTY', 'APPROVED', 'IN_PROGRESS').ok).toBe(true);
    expect(decide('FACULTY', 'IN_PROGRESS', 'COMPLETED').ok).toBe(true);
    expect(decide('STUDENT', 'REJECTED', 'PROPOSED').ok).toBe(true);
  });

  it('maps role/relationship failures to 403 and state failures to 409', () => {
    expect(decide('STUDENT', 'PROPOSED', 'APPROVED')).toMatchObject({ ok: false, http: 403 });
    expect(decide('FACULTY', 'PROPOSED', 'APPROVED', false)).toMatchObject({ ok: false, http: 403 });
    expect(decide('ADMIN', 'PROPOSED', 'PROPOSED')).toMatchObject({ ok: false, http: 403 }); // admin is never the team
    expect(decide('FACULTY', 'PROPOSED', 'COMPLETED')).toMatchObject({ ok: false, http: 409, code: 'INVALID_PROJECT_TRANSITION' });
    expect(decide('FACULTY', 'COMPLETED', 'IN_PROGRESS')).toMatchObject({ ok: false, http: 409 });
  });

  it('requires a non-blank comment to reject', () => {
    expect(decide('FACULTY', 'PROPOSED', 'REJECTED')).toMatchObject({ ok: false, http: 400, code: 'COMMENT_REQUIRED' });
    expect(decide('FACULTY', 'PROPOSED', 'REJECTED', true, '  ')).toMatchObject({ ok: false, code: 'COMMENT_REQUIRED' });
  });

  it('COMPLETED is terminal for every actor', () => {
    for (const role of ['STUDENT', 'FACULTY', 'ADMIN'] as ActorRole[]) {
      for (const to of PROJECT_STATUSES) expect(decide(role, 'COMPLETED', to, true, 'x').ok).toBe(false);
    }
  });
});

describe('availableTransitions / canEditProjectMetadata', () => {
  it('offers nothing to unrelated non-admin actors', () => {
    expect(availableTransitions({ role: 'FACULTY', related: false }, 'PROPOSED')).toEqual([]);
    expect(availableTransitions({ role: 'STUDENT', related: false }, 'REJECTED')).toEqual([]);
  });
  it('agrees with canTransition for every actor/state/target', () => {
    for (const role of ['STUDENT', 'FACULTY', 'ADMIN'] as ActorRole[]) {
      for (const from of PROJECT_STATUSES) {
        const offered = availableTransitions({ role, related: true }, from);
        for (const to of PROJECT_STATUSES) {
          expect(offered.includes(to)).toBe(decide(role, from, to, true, 'x').ok);
        }
      }
    }
  });
  it('allows metadata edits only while REJECTED', () => {
    expect(PROJECT_STATUSES.filter(canEditProjectMetadata)).toEqual(['REJECTED']);
  });
});
