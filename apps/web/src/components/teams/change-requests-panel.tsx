'use client';
import { useCallback, useEffect, useState } from 'react';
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

/** Faculty view: ask the admin to move a student to another team, and track those requests. Faculty never edit rosters directly. */
export function ChangeRequestsPanel({ teamId, members }: Readonly<{ teamId: string; members: Member[] }>) {
  const [requests, setRequests] = useState<TeamChangeRequestRow[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [studentId, setStudentId] = useState('');
  const [toTeamId, setToTeamId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [mine, t] = await Promise.all([api.getMyTeamChangeRequests(), api.getChangeTargets(teamId)]);
      setRequests(mine.requests);
      setTargets(t.teams);
    } catch (e: unknown) {
      setError(e instanceof ApiError ? e.message : 'Could not load change requests.');
    }
  }, [teamId]);

  useEffect(() => { load(); }, [load]);

  const memberIds = new Set(members.map((m) => m.id));
  const mine = requests.filter((r) => memberIds.has(r.student.id) || r.fromTeam.id === teamId);
  const pendingFor = new Set(mine.filter((r) => r.status === 'PENDING').map((r) => r.student.id));
  const eligible = members.filter((m) => !pendingFor.has(m.id));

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
    <div data-testid="change-requests">
      <Section title="Team change requests" description="Ask the admin to move a student. Only the admin changes teams.">
        <div className="space-y-4">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <form onSubmit={submit} className="max-w-prose space-y-3">
            <Field label="Student">
              <Select value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
                <option value="">Choose a student</option>
                {eligible.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.rollNumber})</option>)}
              </Select>
            </Field>
            <Field label="Move to">
              <Select value={toTeamId} onChange={(e) => setToTeamId(e.target.value)} required>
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
          {mine.length > 0 && (
            <ul className="divide-y divide-border border-y border-border" data-testid="my-requests">
              {mine.map((r) => (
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
          )}
        </div>
      </Section>
    </div>
  );
}
