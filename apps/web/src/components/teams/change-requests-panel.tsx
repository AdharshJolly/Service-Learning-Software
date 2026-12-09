'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { TeamChangeRequestRow, TeamFill } from '@/lib/api/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { Section } from '@/components/layout/section';

type Member = { id: string; name: string; rollNumber: string };
type Target = { id: string; name: string; fill: TeamFill };

const STATUS_BADGE = { PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger', CANCELLED: 'neutral' } as const;

/** A member picked from the roster; the nonce lets the same student be picked twice in a row. */
export type ChangeRequestPreselect = { studentId: string; nonce: number };

/**
 * Faculty view: ask the admin to move a student to another team, and track those requests. Faculty never edit rosters directly.
 * "My requests" lists every request this faculty member made, across all of their teams (the API returns only their own).
 */
export function ChangeRequestsPanel({
  teamId,
  members,
  preselect = null,
}: Readonly<{ teamId: string; members: Member[]; preselect?: ChangeRequestPreselect | null }>) {
  const [requests, setRequests] = useState<TeamChangeRequestRow[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [studentId, setStudentId] = useState('');
  const [toTeamId, setToTeamId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loaded, setLoaded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLSelectElement>(null);

  const load = useCallback(async () => {
    try {
      const [mine, t] = await Promise.all([api.getMyTeamChangeRequests(), api.getChangeTargets(teamId)]);
      setRequests(mine.requests);
      setTargets(t.teams);
    } catch (e: unknown) {
      setError(e instanceof ApiError ? e.message : 'Could not load change requests.');
    } finally {
      setLoaded(true);
    }
  }, [teamId]);

  useEffect(() => { load(); }, [load]);

  const pendingFor = new Set(requests.filter((r) => r.status === 'PENDING').map((r) => r.student.id));
  const eligible = members.filter((m) => !pendingFor.has(m.id));

  // A roster "Request team change" click: fill in the student, bring the form into view and move focus to the next field.
  const preselectNonce = preselect?.nonce;
  // Wait until the requests have loaded, or a student with a pending request would look eligible.
  useEffect(() => {
    if (!preselect || !loaded) return;
    const member = members.find((m) => m.id === preselect.studentId);
    if (!member) return;
    if (pendingFor.has(member.id)) {
      setNotice(`${member.name} already has a pending request. Cancel it below to send a new one.`);
    } else {
      setNotice('');
      setStudentId(member.id);
    }
    rootRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    targetRef.current?.focus();
    // Runs once per click (or once the first load finishes); pendingFor and members are read at that moment on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectNonce, loaded]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.createTeamChangeRequest({ studentId, toTeamId, reason: reason.trim() });
      setStudentId(''); setToTeamId(''); setReason('');
      // The create response is only { id, status }; refetch the list for the full row. Target fills are unchanged by a request.
      setRequests((await api.getMyTeamChangeRequests()).requests);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : 'Could not send the request.');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    setError('');
    try {
      await api.cancelTeamChangeRequest(id);
      setRequests((rs) => rs.map((r) => (r.id === id ? { ...r, status: 'CANCELLED' } : r)));
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : 'Could not cancel the request.');
    }
  }

  return (
    <div data-testid="change-requests" ref={rootRef} className="scroll-mt-4">
      <Section title="Team change requests" description="Ask the admin to move a student. Only the admin changes teams.">
        <div className="space-y-4">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          {notice && <InlineAlert tone="warning">{notice}</InlineAlert>}
          <form onSubmit={submit} className="max-w-prose space-y-3">
            <Field label="Student">
              <Select value={studentId} onChange={(e) => { setStudentId(e.target.value); setNotice(''); }} required>
                <option value="">Choose a student</option>
                {eligible.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.rollNumber})</option>)}
              </Select>
            </Field>
            <Field label="Move to">
              <Select ref={targetRef} value={toTeamId} onChange={(e) => setToTeamId(e.target.value)} required>
                <option value="">Choose a team</option>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} ({t.fill.size} / {t.fill.max}{t.fill.full ? ', full' : ''})</option>
                ))}
              </Select>
            </Field>
            <Field label="Reason">
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} required />
            </Field>
            <Button type="submit" size="sm" loading={busy} disabled={!studentId || !toTeamId || reason.trim().length < 3}>Send request</Button>
          </form>
          {requests.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-medium text-foreground">My requests, all teams</h3>
              <ul className="divide-y divide-border border-y border-border" data-testid="my-requests">
                {requests.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <span>
                      {r.student.name}: {r.fromTeam.name} to {r.toTeam.name}
                      {r.decisionNote && <span className="block text-caption text-foreground-muted">Admin note: {r.decisionNote}</span>}
                    </span>
                    <span className="flex items-center gap-2">
                      <Badge variant={STATUS_BADGE[r.status]}>{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</Badge>
                      {r.status === 'PENDING' && <Button size="sm" variant="ghost" onClick={() => cancel(r.id)}>Cancel</Button>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Section>
    </div>
  );
}
