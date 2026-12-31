"use client";

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import type { Cycle, FacultyProfile, StudentProfile, TeamDetail, TeamOverviewRow } from '@/lib/api/types';
import { Section } from '@/components/layout/section';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/data/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { InlineAlert } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogFooter, ConfirmDialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { AccountLinkNotice } from '@/components/users/account-link-notice';

const msg = (e: unknown, fallback: string) => (e instanceof ApiError || e instanceof Error ? e.message : fallback);

type Dlg = null | { kind: 'remove' | 'move'; student: StudentProfile } | { kind: 'add' } | { kind: 'create' } | { kind: 'archive' } | { kind: 'restore' } | { kind: 'delete' };

/** Admin view of one team: roster with register number and class, plus every roster/faculty/leader action. */
export default function AdminTeamPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [backToRequests, setBackToRequests] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(globalThis.location.search);
    setBackToRequests(q.get('from') === 'team-requests' ? `/admin/team-requests?tab=${q.get('tab') === 'history' ? 'history' : 'pending'}` : null);
  }, []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [invite, setInvite] = useState<{ who: string; emailSent: boolean; emailError?: string; link: string } | null>(null);
  const [actionError, setActionError] = useState('');
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const [detail, setDetail] = useState<TeamDetail | null>(null);
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [faculty, setFaculty] = useState<FacultyProfile[]>([]);
  const [students, setStudents] = useState<StudentProfile[]>([]);
  // Other teams are only needed by the Move dialog, so they load when it opens (null = not loaded yet).
  const [teams, setTeams] = useState<TeamOverviewRow[] | null>(null);

  const [teamName, setTeamName] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [suggested, setSuggested] = useState<Set<string>>(new Set());
  const [dlg, setDlg] = useState<Dlg>(null);
  const [pickStudent, setPickStudent] = useState('');
  const [targetTeam, setTargetTeam] = useState('');
  const [nu, setNu] = useState({ name: '', email: '', registerNumber: '', className: '' });

  // The team-specific data: the roster and the unassigned-student pool change with every action; cycles and faculty do not.
  // Bumped whenever the team fills change, so an overview request started before that is dropped.
  const teamsGen = useRef(0);
  const applyTeam = useCallback((t: TeamDetail, s: { students: StudentProfile[] }) => {
    setDetail(t);
    setStudents(s.students);
    teamsGen.current += 1;
    setTeams(null); // team fills changed, so the Move dialog reloads them
    setTeamName(t.team.name);
    setFacultyId(t.faculty[0]?.id ?? '');
    api.getSuggestedFaculty(params.id).then((r) => setSuggested(new Set(r.facultyIds))).catch(() => setSuggested(new Set()));
  }, [params.id]);

  const load = useCallback(async () => {
    setError('');
    try {
      const [t, c, f, s] = await Promise.all([
        api.getTeam(params.id),
        api.getCycles(),
        api.getFaculty(),
        api.getStudents(),
      ]);
      setCycles(c.cycles);
      setFaculty(f.faculty);
      applyTeam(t, s);
    } catch (e: unknown) {
      setError(msg(e, 'Failed to fetch data'));
    } finally {
      setLoading(false);
    }
  }, [params.id, applyTeam]);

  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, done: string, close = true) => {
    setBusy(true);
    setActionError('');
    setNotice('');
    setInvite(null);
    setRefreshFailed(false);
    try {
      await fn();
    } catch (e: unknown) {
      setActionError(msg(e, 'Action failed'));
      setBusy(false);
      return;
    }
    if (close) setDlg(null);
    setNotice(done);
    await refresh();
    setBusy(false);
  };

  /** Re-reads only what a mutation changes (the team and the student pool). A failure leaves a Reload, never a repeat of the saved change. */
  const refresh = async () => {
    try {
      const [t, s] = await Promise.all([api.getTeam(params.id), api.getStudents()]);
      applyTeam(t, s);
      setRefreshFailed(false);
    } catch {
      setRefreshFailed(true);
    }
  };

  if (loading) return <LoadingState message="Loading team details..." />;
  if (error || !detail) return <ErrorState message={error || 'Team not found'} onRetry={load} />;

  const { team, members, project } = detail;
  const fill = detail.fill ?? null;
  const cycle = cycles.find((c) => c.id === team.cycleId);
  const unassigned = students.filter((s) => !s.teamId);
  const openMove = (student: StudentProfile) => {
    setDlg({ kind: 'move', student });
    if (teams) return;
    const gen = teamsGen.current;
    api.getAllTeamOverview()
      .then((all) => { if (gen === teamsGen.current) setTeams(all); })
      // Left unloaded (null) so opening Move again retries the request.
      .catch((e: unknown) => {
        if (gen !== teamsGen.current) return;
        setTeams(null);
        setActionError(msg(e, 'Could not load teams'));
      });
  };
  const otherTeams = (teams ?? []).filter((t) => t.id !== team.id && !t.fill.full && !t.fill.overLimit && t.cycleStatus !== 'COMPLETED');
  const closeDlg = () => { setDlg(null); setActionError(''); setPickStudent(''); setTargetTeam(''); };
  const archived = Boolean(team.archivedAt);
  // A deleted team has no page to refresh: leave for the list instead of running `refresh`.
  const removeTeam = async () => {
    setBusy(true);
    setActionError('');
    try {
      await api.deleteTeam(team.id);
      router.push('/admin/teams');
    } catch (e: unknown) {
      setActionError(msg(e, 'Could not delete the team'));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8 pb-20">
      {backToRequests && <Link href={backToRequests} className="inline-flex min-h-11 items-center text-sm font-medium text-primary-text hover:underline" data-testid="back-to-requests">Back to team requests</Link>}
      <PageHeader title={team.name} description={`${cycle?.name ?? 'Cycle'}. Only admins change the roster or the faculty.`}>
        {archived
          ? <Button variant="outline" disabled={busy} onClick={() => setDlg({ kind: 'restore' })}>Restore team</Button>
          : <Button variant="outline" disabled={busy} onClick={() => setDlg({ kind: 'archive' })}>Archive team</Button>}
        <Button variant="outline" disabled={busy} onClick={() => setDlg({ kind: 'delete' })}>Delete team</Button>
      </PageHeader>

      {archived && (
        <InlineAlert tone="warning">
          This team is archived. It is hidden from team lists and cannot be changed. Restore it to edit the roster again.
        </InlineAlert>
      )}
      {notice && <InlineAlert tone="success">{notice}</InlineAlert>}
      {invite && <AccountLinkNotice who={invite.who} emailSent={invite.emailSent} emailError={invite.emailError} link={invite.link} />}
      {refreshFailed && (
        <InlineAlert tone="warning">
          Saved, but the page could not refresh, so the list below may be out of date.{' '}
          <Button variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={async () => { setBusy(true); await refresh(); setBusy(false); }}>Reload</Button>
        </InlineAlert>
      )}
      {actionError && !dlg && <InlineAlert tone="danger">{actionError}</InlineAlert>}

      <div className="grid grid-cols-1 gap-x-12 gap-y-10 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section
          title="Members"
          description="Register number and class for each student"
          actions={
            <>
              <Button variant="outline" size="sm" disabled={archived} onClick={() => setDlg({ kind: 'add' })}>Add existing student</Button>
              <Button variant="outline" size="sm" disabled={archived} onClick={() => setDlg({ kind: 'create' })}>Create new student</Button>
            </>
          }
        >
          {members.length === 0 ? (
            <EmptyState
              title="No members yet"
              description="Add a student who has no team, or create a new student into this team."
              action={archived ? undefined : <Button onClick={() => setDlg({ kind: 'add' })}>Add existing student</Button>}
            />
          ) : (
            <Table label="Team members">
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Register number</TableHead>
                  <TableHead>Class</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="font-medium">
                      {m.name}
                      {team.leaderId === m.id && <Badge variant="info" className="ml-2">Leader</Badge>}
                    </TableCell>
                    <TableCell className="tabular-nums">{m.rollNumber}</TableCell>
                    <TableCell>{m.section ?? ''}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap justify-end gap-1">
                        {team.leaderId !== m.id && (
                          <Button variant="ghost" size="sm" disabled={busy || archived} onClick={() => run(() => api.updateTeam(team.id, { name: team.name, cycleId: team.cycleId, leaderId: m.id }), `${m.name} is now the leader.`, false)}>
                            Make leader
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" disabled={busy || archived} onClick={() => openMove(m)}>Move</Button>
                        <Button variant="ghost" size="sm" disabled={busy || archived} onClick={() => setDlg({ kind: 'remove', student: m })}>Remove</Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title="Team details" description="Name, faculty and status">
          <div className="space-y-5">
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
            <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-1">
              <Field label="Team name">
                <Input value={teamName} onChange={(e) => setTeamName(e.target.value)} maxLength={255} disabled={archived} />
              </Field>
              <Field label="Faculty advisor">
                <Select value={facultyId} onChange={(e) => setFacultyId(e.target.value)} disabled={archived}>
                  <option value="">None</option>
                  {faculty.filter((f) => f.status !== 'INACTIVE' || f.id === detail.faculty[0]?.id).sort((a, b) => Number(suggested.has(b.id)) - Number(suggested.has(a.id)))
                    .map((f) => <option key={f.id} value={f.id}>{f.name}{suggested.has(f.id) ? ', covers this team class' : ''}</option>)}
                </Select>
              </Field>
            </div>
            <Button
              loading={busy}
              disabled={!teamName.trim() || archived}
              onClick={() => run(() => api.updateTeam(team.id, { name: teamName.trim(), cycleId: team.cycleId, ...(facultyId !== (detail.faculty[0]?.id ?? '') && { facultyId: facultyId || null }) }), 'Team saved.', false)}
            >
              Save details
            </Button>
          </div>
        </Section>
      </div>


      <Dialog open={dlg?.kind === 'add'} onOpenChange={(o) => !o && closeDlg()}>
        <DialogContent title="Add existing student" description="Only students without a team are listed.">
          <Field label="Student">
            <Select value={pickStudent} onChange={(e) => setPickStudent(e.target.value)}>
              <option value="">Select a student...</option>
              {unassigned.map((s) => <option key={s.id} value={s.id}>{s.name}, {s.rollNumber}{s.section ? `, ${s.section}` : ''}</option>)}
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
                setInvite({ who: res.user.email, emailSent: res.emailSent, emailError: res.emailError, link: res.inviteLink });
              }, 'Student created and added to the team.')}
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
              <option value="">{teams ? 'Select a team...' : 'Loading teams...'}</option>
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

      <ConfirmDialog
        open={dlg?.kind === 'archive'}
        onOpenChange={(o) => !o && closeDlg()}
        title={`Archive ${team.name}?`}
        description="The team is hidden from lists and becomes read-only. Its project, reports and history are kept, and you can restore it later."
        confirmLabel="Archive team"
        destructive
        loading={busy}
        error={dlg?.kind === 'archive' ? actionError : undefined}
        onConfirm={() => run(() => api.archiveTeam(team.id), 'Team archived.')}
      />

      <ConfirmDialog
        open={dlg?.kind === 'restore'}
        onOpenChange={(o) => !o && closeDlg()}
        title={`Restore ${team.name}?`}
        description="The team returns to the team lists and can be edited again."
        confirmLabel="Restore team"
        loading={busy}
        error={dlg?.kind === 'restore' ? actionError : undefined}
        onConfirm={() => run(() => api.restoreTeam(team.id), 'Team restored.')}
      />

      <ConfirmDialog
        open={dlg?.kind === 'delete'}
        onOpenChange={(o) => !o && closeDlg()}
        title={`Delete ${team.name}?`}
        description="This permanently removes the team and its roster links. It only works for a team with no project, reports, updates or requests; otherwise archive it instead. This cannot be undone."
        confirmLabel="Delete team"
        destructive
        loading={busy}
        error={dlg?.kind === 'delete' ? actionError : undefined}
        onConfirm={removeTeam}
      />
    </div>
  );
}
