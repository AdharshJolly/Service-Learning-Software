"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import type { Cycle, FacultyProfile, StudentProfile, TeamDetail, TeamOverviewRow } from '@/lib/api/types';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { InlineAlert } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogFooter, ConfirmDialog } from '@/components/ui/dialog';
import { ArrowLeft, Crown, Save, UserMinus, UserPlus, MoveRight } from 'lucide-react';
import { ReportPanel } from '@/components/reports/report-panel';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';

const msg = (e: unknown, fallback: string) => (e instanceof ApiError || e instanceof Error ? e.message : fallback);

type Dlg = null | { kind: 'remove' | 'move'; student: StudentProfile } | { kind: 'add' } | { kind: 'create' };

/** Admin view of one team: roster with register number and class, plus every roster/faculty/leader action. */
export default function AdminTeamPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);

  const [detail, setDetail] = useState<TeamDetail | null>(null);
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [faculty, setFaculty] = useState<FacultyProfile[]>([]);
  const [students, setStudents] = useState<StudentProfile[]>([]);
  const [assigned, setAssigned] = useState<Set<string>>(new Set());
  const [teams, setTeams] = useState<TeamOverviewRow[]>([]);
  const [fill, setFill] = useState<TeamOverviewRow['fill'] | null>(null);

  const [teamName, setTeamName] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [suggested, setSuggested] = useState<Set<string>>(new Set());
  const [dlg, setDlg] = useState<Dlg>(null);
  const [pickStudent, setPickStudent] = useState('');
  const [targetTeam, setTargetTeam] = useState('');
  const [nu, setNu] = useState({ name: '', email: '', registerNumber: '', className: '' });

  const load = useCallback(async () => {
    setError('');
    try {
      const [t, c, f, s, overview] = await Promise.all([
        api.getTeam(params.id),
        api.getCycles(),
        api.getFaculty(),
        api.getStudents(),
        api.getTeamOverview({ pageSize: 100 }),
      ]);
      setDetail(t);
      setCycles(c.cycles);
      setFaculty(f.faculty);
      setStudents(s.students);
      setTeams(overview.teams);
      setAssigned(new Set(overview.teams.flatMap((x) => x.members.map((m) => m.studentId))));
      setFill(overview.teams.find((x) => x.id === params.id)?.fill ?? null);
      setTeamName(t.team.name);
      setFacultyId(t.faculty[0]?.id ?? '');
      api.getSuggestedFaculty(params.id).then((r) => setSuggested(new Set(r.facultyIds))).catch(() => setSuggested(new Set()));
    } catch (e: unknown) {
      setError(msg(e, 'Failed to fetch data'));
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, done: string, close = true) => {
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await fn();
      if (close) setDlg(null);
      setNotice(done);
      await load();
    } catch (e: unknown) {
      setActionError(msg(e, 'Action failed'));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingState message="Loading team details..." />;
  if (error || !detail) return <ErrorState message={error || 'Team not found'} onRetry={load} />;

  const { team, members, project } = detail;
  const cycle = cycles.find((c) => c.id === team.cycleId);
  const unassigned = students.filter((s) => !assigned.has(s.id));
  const otherTeams = teams.filter((t) => t.id !== team.id && !t.fill.full && !t.fill.overLimit && t.cycleStatus !== 'COMPLETED');
  const closeDlg = () => { setDlg(null); setActionError(''); setPickStudent(''); setTargetTeam(''); };

  return (
    <div className="space-y-6 pb-20">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/teams')} className="-ml-3">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Teams
        </Button>
      </div>
      <PageHeader title={team.name} description={`${cycle?.name ?? 'Cycle'} · Only admins change the roster or the faculty.`} />

      {notice && <InlineAlert tone="success">{notice}</InlineAlert>}
      {actionError && !dlg && <InlineAlert tone="danger">{actionError}</InlineAlert>}

      <ReportPanel testId="team-report-panel" title="Team report" description="Generate an immutable PDF and presentation of this team's project, weekly progress, reviews, field visits and evidence." scope={{ reportType: 'TEAM', teamId: params.id }} />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section aria-labelledby="team-details-heading" className="space-y-4">
          <SectionHeader id="team-details-heading" title="Team details" description="Name, faculty and status" />
          <Card>
            <CardContent className="space-y-5 p-6">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={project ? 'info' : 'neutral'}>{project ? `Project: ${project.status.replace('_', ' ').toLowerCase()}` : 'No project'}</Badge>
                {cycle && <Badge variant="neutral">Cycle: {cycle.status.toLowerCase()}</Badge>}
                {fill && (
                  <>
                    <Badge variant={fill.overLimit ? 'danger' : 'neutral'}>{fill.size} / {fill.max}</Badge>
                    {fill.incomplete && <Badge variant="warning">Incomplete (min {fill.min})</Badge>}
                    {fill.full && !fill.overLimit && <Badge variant="info">Full</Badge>}
                    {fill.overLimit && <Badge variant="danger">Over limit</Badge>}
                  </>
                )}
              </div>
              <Field label="Team name">
                <Input value={teamName} onChange={(e) => setTeamName(e.target.value)} maxLength={255} />
              </Field>
              <Field label="Faculty advisor">
                <Select value={facultyId} onChange={(e) => setFacultyId(e.target.value)}>
                  <option value="">None</option>
                  {[...faculty].sort((a, b) => Number(suggested.has(b.id)) - Number(suggested.has(a.id)))
                    .map((f) => <option key={f.id} value={f.id}>{f.name}{suggested.has(f.id) ? " · covers this team's class" : ''}</option>)}
                </Select>
              </Field>
              <Button
                loading={busy}
                disabled={!teamName.trim()}
                onClick={() => run(() => api.updateTeam(team.id, { name: teamName.trim(), cycleId: team.cycleId, facultyId: facultyId || null }), 'Team saved.', false)}
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                Save details
              </Button>
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="roster-heading" className="space-y-4">
          <SectionHeader id="roster-heading" title="Members" description="Register number and class for each student" />
          <Card>
            <CardContent className="space-y-4 p-6">
              {members.length === 0 ? (
                <p className="text-sm text-foreground-muted">No members yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {members.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {m.name}
                          {team.leaderId === m.id && <Badge variant="info" className="ml-2">Leader</Badge>}
                        </p>
                        <p className="text-caption text-foreground-muted">{m.rollNumber}{m.section ? ` · ${m.section}` : ''}</p>
                      </div>
                      <div className="flex gap-1">
                        {team.leaderId !== m.id && (
                          <Button variant="ghost" size="sm" disabled={busy} onClick={() => run(() => api.updateTeam(team.id, { name: team.name, cycleId: team.cycleId, leaderId: m.id }), `${m.name} is now the leader.`, false)}>
                            <Crown className="h-4 w-4" aria-hidden="true" />
                            Make leader
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDlg({ kind: 'move', student: m })}>
                          <MoveRight className="h-4 w-4" aria-hidden="true" />
                          Move
                        </Button>
                        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDlg({ kind: 'remove', student: m })}>
                          <UserMinus className="h-4 w-4" aria-hidden="true" />
                          Remove
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setDlg({ kind: 'add' })}>
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Add existing student
                </Button>
                <Button variant="outline" onClick={() => setDlg({ kind: 'create' })}>
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Create new student
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      </div>

      <Dialog open={dlg?.kind === 'add'} onOpenChange={(o) => !o && closeDlg()}>
        <DialogContent title="Add existing student" description="Only students without a team are listed.">
          <Field label="Student">
            <Select value={pickStudent} onChange={(e) => setPickStudent(e.target.value)}>
              <option value="">Select a student...</option>
              {unassigned.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.rollNumber}{s.section ? ` · ${s.section}` : ''}</option>)}
            </Select>
          </Field>
          {actionError && <InlineAlert tone="danger" className="mt-3">{actionError}</InlineAlert>}
          <DialogFooter>
            <Button variant="outline" onClick={closeDlg} disabled={busy}>Cancel</Button>
            <Button loading={busy} disabled={!pickStudent} onClick={() => run(() => api.addTeamMember(team.id, pickStudent), 'Student added.')}>Add to team</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dlg?.kind === 'create'} onOpenChange={(o) => !o && closeDlg()}>
        <DialogContent title="Create new student" description="The student gets an email invite to set a password and joins this team.">
          <div className="space-y-4">
            <Field label="Name"><Input value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} /></Field>
            <Field label="Email"><Input type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></Field>
            <Field label="Register number"><Input value={nu.registerNumber} onChange={(e) => setNu({ ...nu, registerNumber: e.target.value })} className="font-mono" /></Field>
            <Field label="Class"><Input value={nu.className} onChange={(e) => setNu({ ...nu, className: e.target.value })} /></Field>
          </div>
          {actionError && <InlineAlert tone="danger" className="mt-3">{actionError}</InlineAlert>}
          <DialogFooter>
            <Button variant="outline" onClick={closeDlg} disabled={busy}>Cancel</Button>
            <Button
              loading={busy}
              disabled={!nu.name.trim() || !nu.email.trim() || !nu.registerNumber.trim() || !nu.className.trim()}
              onClick={() => run(async () => {
                const res = await api.createUser({ role: 'STUDENT', name: nu.name.trim(), email: nu.email.trim(), registerNumber: nu.registerNumber.trim(), className: nu.className.trim(), teamId: team.id });
                setNu({ name: '', email: '', registerNumber: '', className: '' });
                if (!res.emailSent) setNotice(`Student created, but the invite email was not sent. Invite link: ${res.inviteLink}`);
              }, 'Student created and invited.')}
            >
              Create and add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dlg?.kind === 'move'} onOpenChange={(o) => !o && closeDlg()}>
        <DialogContent title={dlg?.kind === 'move' ? `Move ${dlg.student.name}` : 'Move student'} description="Only teams with room are listed.">
          <Field label="Target team">
            <Select value={targetTeam} onChange={(e) => setTargetTeam(e.target.value)}>
              <option value="">Select a team...</option>
              {otherTeams.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.fill.size} / {t.fill.max})</option>)}
            </Select>
          </Field>
          {actionError && <InlineAlert tone="danger" className="mt-3">{actionError}</InlineAlert>}
          <DialogFooter>
            <Button variant="outline" onClick={closeDlg} disabled={busy}>Cancel</Button>
            <Button loading={busy} disabled={!targetTeam} onClick={() => dlg?.kind === 'move' && run(() => api.moveTeamMember(team.id, dlg.student.id, targetTeam), 'Student moved.')}>Move</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={dlg?.kind === 'remove'}
        onOpenChange={(o) => !o && closeDlg()}
        title={dlg?.kind === 'remove' ? `Remove ${dlg.student.name}?` : 'Remove student'}
        description="The student stays an account but leaves this team until placed in another."
        confirmLabel="Remove from team"
        destructive
        loading={busy}
        onConfirm={() => dlg?.kind === 'remove' ? run(() => api.removeTeamMember(team.id, dlg.student.id), 'Student removed.') : undefined}
      />
    </div>
  );
}
