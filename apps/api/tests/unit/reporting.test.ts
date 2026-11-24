import { describe, it, expect } from 'vitest';
import { buildFacultyPayload, buildTeamPayload, REPORT_SCHEMA_VERSION, type TeamReportInput } from '../../src/domain/reporting';
import { deriveAttention, weeklyRows } from '../../src/domain/monitoring';
import { buildReportDocument, fmtDate, fmtDateTime, fmtSize, NONE_RECORDED, NOT_PROVIDED } from '../../src/domain/report-document';
import type { TeamReportSnapshot } from '../../src/domain/reporting';
import { canonicalJson } from '../../src/reporting/canonical';
import { rendererFor } from '../../src/reporting/renderers';

const now = new Date('2026-06-15T12:00:00Z');
const day = 86_400_000;
const at = (o: number) => new Date(now.getTime() + o * day);

function input(over: Partial<TeamReportInput> = {}): TeamReportInput {
  return {
    now,
    team: { name: 'Team A', createdAt: at(-90), leaderId: 's2' },
    cycle: { name: 'Cycle', academicYear: '2026-2027', department: 'CS', startDate: at(-100), endDate: at(200) },
    members: [
      { id: 's1', name: 'Zed', rollNumber: '3', className: 'BCA' },
      { id: 's2', name: 'Amy', rollNumber: '2', className: 'BCA' },
      { id: 's3', name: 'Amy', rollNumber: '1', className: 'BCA' },
    ],
    faculty: [{ id: 'f2', name: 'Prof B', department: 'CS' }, { id: 'f1', name: 'Dr A', department: 'CS' }],
    project: { title: 'Project', description: 'Desc', status: 'IN_PROGRESS', feedback: null, createdAt: at(-80), updatedAt: at(-70) },
    history: [
      { id: 'h2', fromStatus: 'PROPOSED', toStatus: 'APPROVED', comment: 'ok', createdAt: at(-60) },
      { id: 'h1', fromStatus: null, toStatus: 'PROPOSED', comment: null, createdAt: at(-80) },
    ],
    community: { name: 'NGO', contactInfo: null, location: 'Town' },
    periods: [
      { id: 'p2', weekNumber: 'Week 2', startDate: at(-20), endDate: at(-14), status: 'CLOSED' },
      { id: 'p1', weekNumber: 'Week 1', startDate: at(-30), endDate: at(-24), status: 'CLOSED' },
      { id: 'p3', weekNumber: 'Week 3', startDate: at(-3), endDate: at(4), status: 'OPEN' },
      { id: 'p4', weekNumber: 'Week 4 (draft period)', startDate: at(5), endDate: at(12), status: 'DRAFT' },
    ],
    updates: [
      { id: 'u1', reportingPeriodId: 'p1', status: 'REVIEWED', submittedAt: at(-28), summary: 'sum1', workCompleted: 'w1', challenges: null, nextSteps: 'n1' },
      { id: 'u2', reportingPeriodId: 'p2', status: 'DRAFT', submittedAt: null, summary: 'SECRET-DRAFT-SUMMARY', workCompleted: 'SECRET-DRAFT-WORK', challenges: 'SECRET-DRAFT-CHALLENGE', nextSteps: 'SECRET-DRAFT-NEXT' },
    ],
    reviews: [
      { id: 'r1', weeklyUpdateId: 'u1', remarks: 'old remarks', reviewedAt: at(-27), reviewerName: 'Dr A' },
      { id: 'r2', weeklyUpdateId: 'u1', remarks: 'newest remarks', reviewedAt: at(-26), reviewerName: 'Prof B' },
    ],
    visits: [
      { id: 'v2', title: 'Second', visitedAt: at(-10), purpose: 'p', outcome: null, createdAt: at(-10), createdByName: 'Amy' },
      { id: 'v1', title: 'First', visitedAt: at(-15), purpose: 'p', outcome: 'o', createdAt: at(-15), createdByName: 'Zed' },
    ],
    evidence: [
      { id: 'e2', visitId: 'v1', fileName: 'b.jpg', type: 'PHOTO', mimeType: 'image/jpeg', sizeBytes: 10, caption: null, capturedAt: null, createdAt: at(-14), latitude: 12.5, longitude: 77.5, locationSource: 'DEVICE', deletedAt: null },
      { id: 'e1', visitId: 'v1', fileName: 'a.jpg', type: 'PHOTO', mimeType: 'image/jpeg', sizeBytes: 10, caption: 'cap', capturedAt: null, createdAt: at(-14), latitude: null, longitude: null, locationSource: null, deletedAt: null },
      { id: 'e3', visitId: 'v1', fileName: 'DELETED-EVIDENCE.pdf', type: 'DOCUMENT', mimeType: 'application/pdf', sizeBytes: 10, caption: null, capturedAt: null, createdAt: at(-13), latitude: null, longitude: null, locationSource: null, deletedAt: at(-12) },
    ],
    ...over,
  };
}

describe('team report snapshot builder', () => {
  const p = buildTeamPayload(input());

  it('sorts members, faculty, weekly periods, visits and evidence explicitly', () => {
    expect(p.members.map((m) => `${m.name}/${m.rollNumber}`)).toEqual(['Amy/1', 'Amy/2', 'Zed/3']);
    expect(p.members.find((m) => m.rollNumber === '2')!.isLeader).toBe(true);
    expect(p.faculty.map((f) => f.name)).toEqual(['Dr A', 'Prof B']);
    expect(p.weekly.periods.map((w) => w.weekNumber)).toEqual(['Week 1', 'Week 2', 'Week 3']); // oldest first; DRAFT period is not owed
    expect(p.fieldWork.visits.map((v) => v.title)).toEqual(['First', 'Second']);
    expect(p.fieldWork.visits[0]!.evidence.map((e) => e.fileName)).toEqual(['a.jpg', 'b.jpg']); // same timestamp: name breaks the tie
    expect(p.project!.history.map((h) => h.toStatus)).toEqual(['PROPOSED', 'APPROVED']);
  });

  it('is independent of input row order (deterministic)', () => {
    const base = input();
    const shuffled = input({
      members: [...base.members].reverse(), faculty: [...base.faculty].reverse(), periods: [...base.periods].reverse(), updates: [...base.updates].reverse(),
      reviews: [...base.reviews].reverse(), visits: [...base.visits].reverse(), evidence: [...base.evidence].reverse(), history: [...base.history].reverse(),
    });
    expect(canonicalJson(buildTeamPayload(shuffled))).toBe(canonicalJson(p));
  });

  it('never includes draft text; the draft is visible only as a draft with no content', () => {
    const json = JSON.stringify(p);
    expect(json).not.toContain('SECRET-DRAFT');
    const week2 = p.weekly.periods.find((w) => w.weekNumber === 'Week 2')!;
    expect(week2.update).toEqual({ status: 'DRAFT', submittedAt: null, content: null });
    expect(week2.progress).toBe('MISSING'); // period is over: a draft counts as nothing submitted (monitoring rule)
  });

  it('includes submitted/reviewed text and the newest review of the current submission', () => {
    const week1 = p.weekly.periods[0]!;
    expect(week1.update!.content!.summary).toBe('sum1');
    expect(week1.review).toMatchObject({ remarks: 'newest remarks', reviewerName: 'Prof B' });
  });

  it('a review that answered an earlier submission is not attached to a resubmitted update', () => {
    const q = buildTeamPayload(input({ updates: [{ id: 'u1', reportingPeriodId: 'p1', status: 'SUBMITTED', submittedAt: at(-1), summary: 's', workCompleted: 'w', challenges: null, nextSteps: 'n' }] }));
    expect(q.weekly.periods[0]!.review).toBeNull();
  });

  it('excludes soft-deleted evidence from the list and from the counts', () => {
    expect(JSON.stringify(p)).not.toContain('DELETED-EVIDENCE');
    expect(p.fieldWork.evidenceCount).toBe(2);
    expect(p.fieldWork.visitCount).toBe(2);
  });

  it('keeps coordinates only when complete, with their source; never exposes storage keys or hashes', () => {
    const [b, a] = [p.fieldWork.visits[0]!.evidence[1]!, p.fieldWork.visits[0]!.evidence[0]!];
    expect(b.location).toEqual({ latitude: 12.5, longitude: 77.5, source: 'DEVICE' });
    expect(a.location).toBeNull();
    expect(Object.keys(a).sort()).toEqual(['capturedAt', 'caption', 'fileName', 'location', 'mimeType', 'sizeBytes', 'type', 'uploadedAt'].sort());
  });

  it('uses the monitoring rules for expected periods and progress, judged at the cutoff', () => {
    const base = input();
    const rows = weeklyRows(base.periods, base.updates, base.team.createdAt, now);
    expect(p.weekly.periods.map((w) => w.progress)).toEqual(rows.sort((a, b) => a.period.startDate.getTime() - b.period.startDate.getTime()).map((r) => r.progress));
    expect(p.weekly.summary).toEqual({ expected: 3, submitted: 0, reviewed: 1, needsRevision: 0, missing: 1, draft: 0, notStarted: 1 });
    // a later `now` changes the judgement, which is exactly why the cutoff (not the wall clock) is passed in
    expect(buildTeamPayload(input({ now: at(30) })).weekly.summary.missing).toBe(2);
    expect(deriveAttention).toBeTypeOf('function');
  });

  it('handles a team with nothing: no project, community, periods or visits', () => {
    const empty = buildTeamPayload(input({ project: null, history: [], community: null, periods: [], updates: [], reviews: [], visits: [], evidence: [], members: [], faculty: [], cycle: null }));
    expect(empty.project).toBeNull();
    expect(empty.community).toBeNull();
    expect(empty.weekly.periods).toEqual([]);
    expect(empty.fieldWork).toEqual({ visitCount: 0, evidenceCount: 0, visits: [] });
  });
});

describe('faculty report snapshot builder', () => {
  const team = (id: string, name: string, over: Record<string, unknown> = {}) => ({
    id, name, createdAt: at(-90), cycle: { id: 'c', name: 'Cycle' }, project: { id: `p-${id}`, title: `Project ${name}`, status: 'IN_PROGRESS' as const }, hasCommunity: true,
    periods: [{ id: 'p1', weekNumber: 'Week 1', startDate: at(-10), endDate: at(-3), status: 'CLOSED' as const }],
    updates: [], visitCount: 1, evidenceCount: 2, ...over,
  });

  it('summarises through the faculty-overview rules and sorts teams by name', () => {
    const p = buildFacultyPayload({ now, faculty: { name: 'Dr A', department: 'CS' }, teams: [team('2', 'Zulu'), team('1', 'Alpha', { project: null })] });
    expect(p.teams.map((t) => t.name)).toEqual(['Alpha', 'Zulu']);
    expect(p.summary.totalTeams).toBe(2);
    expect(p.summary.activeProjects).toBe(1);
    expect(p.teams[0]!.attention.map((a) => a.code)).toContain('NO_PROJECT');
    expect(p.teams[1]!.attention).toEqual([{ code: 'WEEKLY_UPDATE_MISSING', weekNumber: 'Week 1' }]);
    expect(p.teams[1]!.visitCount).toBe(1);
  });

  it('has no weekly update text at all', () => {
    const json = JSON.stringify(buildFacultyPayload({ now, faculty: null, teams: [team('1', 'A', { updates: [{ id: 'u', reportingPeriodId: 'p1', status: 'DRAFT', submittedAt: null }] })] }));
    expect(json).not.toMatch(/summary":"|workCompleted|nextSteps/);
  });
});

describe('document model', () => {
  const snapshot = (over: Partial<TeamReportInput> = {}): TeamReportSnapshot => ({
    reportId: '11111111-2222-4333-8444-555555555555', reportType: 'TEAM', scope: { kind: 'TEAM', teamId: 't', teamName: 'Team A', cycleId: 'c', cycleName: 'Cycle' },
    generatedAt: '2026-06-15T12:00:01.000Z', generatedBy: { role: 'FACULTY', name: 'Dr A' }, dataCutoff: '2026-06-15T12:00:00.500Z', schemaVersion: REPORT_SCHEMA_VERSION,
    payload: buildTeamPayload(input(over)),
  });

  it('always has the same sections, in the documented order', () => {
    expect(buildReportDocument(snapshot()).sections.map((s) => s.id)).toEqual(['team', 'project', 'community', 'weekly', 'reviews', 'fieldwork', 'evidence', 'details']);
  });

  it('says "Not provided" / "None recorded" instead of inventing content', () => {
    const doc = buildReportDocument(snapshot({ community: { name: 'NGO', contactInfo: null, location: null }, visits: [], evidence: [], reviews: [] }));
    const text = JSON.stringify(doc);
    expect(text).toContain(NOT_PROVIDED);
    expect(doc.sections.find((s) => s.id === 'evidence')!.blocks).toEqual([{ type: 'paragraph', text: NONE_RECORDED }]);
    expect(doc.sections.find((s) => s.id === 'reviews')!.blocks).toEqual([{ type: 'paragraph', text: NONE_RECORDED }]);
  });

  it('formats dates and sizes without locale or clock dependence', () => {
    expect(fmtDate('2026-06-15T23:59:00Z')).toBe('2026-06-15');
    expect(fmtDateTime('2026-06-15T09:05:00Z')).toBe('2026-06-15 09:05 UTC');
    expect(fmtSize(512)).toBe('512 B');
    expect(fmtSize(2048)).toBe('2.0 KB');
    expect(fmtSize(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  it('is a pure function of the snapshot', () => {
    expect(JSON.stringify(buildReportDocument(snapshot()))).toBe(JSON.stringify(buildReportDocument(snapshot())));
  });

  it('the draft text never reaches the document', () => {
    expect(JSON.stringify(buildReportDocument(snapshot()))).not.toContain('SECRET-DRAFT');
  });
});

describe('schema versioning', () => {
  it('v1 has renderers for both formats; an unknown version fails loudly instead of guessing', () => {
    expect(rendererFor(1, 'PDF')).toBeTypeOf('function');
    expect(rendererFor(1, 'PPTX')).toBeTypeOf('function');
    expect(() => rendererFor(2, 'PDF')).toThrow(/No renderer/);
  });
});

describe('canonicalJson', () => {
  it('is independent of key order and distinguishes values', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 1, x: 2 }], c: null } })).toBe(canonicalJson({ a: { c: null, d: [1, { x: 2, y: 1 }] }, b: 1 }));
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: 2 }));
  });
});
