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
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';

type Member = { id: string; name: string; rollNumber: string };
type Target = { id: string; name: string; fill: TeamFill };

const STATUS_BADGE = { PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger', CANCELLED: 'neutral' } as const;

/** A member picked from the roster; the nonce lets the same student be picked twice in a row. */
export type ChangeRequestPreselect = { studentId: string; nonce: number; opener?: HTMLButtonElement };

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
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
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

  const selected = members.find((m) => m.id === studentId);
  const pending = requests.some((request) => request.status === 'PENDING' && request.student.id === studentId);
  const pendingMemberExists = members.some((m) => m.id === preselect?.studentId);
  useEffect(() => {
    if (!preselect || !pendingMemberExists) return;
    opener.current = preselect.opener ?? null;
    setStudentId(preselect.studentId);
    setToTeamId('');
    setReason('');
    setOpen(true);
  }, [preselect, pendingMemberExists]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !loaded || pending || !selected || !toTeamId || reason.trim().length < 3) return;
    setBusy(true);
    setError('');
    try {
      await api.createTeamChangeRequest({ studentId, toTeamId, reason: reason.trim() });
      setStudentId(''); setToTeamId(''); setReason('');
      setOpen(false);
      setNotice('Team change request sent.');
      // The create response is only { id, status }; refetch the list for the full row. Target fills are unchanged by a request.
      try { setRequests((await api.getMyTeamChangeRequests()).requests); }
      catch { setError('The request was sent. Refresh to see it in the request history.'); }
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
    <div data-testid="change-requests" className="min-w-0 rounded-xl border border-border bg-surface p-4">
      <Section title="Team change requests" description="Track requests you have sent across your teams.">
        <div className="space-y-4">
          {!open && error && <InlineAlert tone="danger">{error}</InlineAlert>}
          {notice && <InlineAlert tone="success">{notice}</InlineAlert>}
          {loaded && !error && requests.length === 0 && <p className="text-sm text-foreground-muted">No requests sent yet.</p>}
          <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
            <DialogContent title="Request a move" description="Choose a destination and explain the request to the coordinator."
              onOpenAutoFocus={(event) => { if (targetRef.current) { event.preventDefault(); targetRef.current.focus(); } }}
              onCloseAutoFocus={(event) => { if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus(); } }}>
              <div className="space-y-4">
                {selected && <p className="text-sm font-semibold">{selected.name} · {selected.rollNumber}</p>}
                {error && <InlineAlert tone="danger">{error}</InlineAlert>}
                {pending && <InlineAlert tone="warning">{selected?.name} already has a pending request. Cancel it in request history before sending another.</InlineAlert>}
                {!pending && !loaded && <output className="block">Loading destination teams…</output>}
                {!pending && loaded && targets.length === 0 && <p className="text-sm text-foreground-muted">There are no other teams available in this cycle.</p>}
                {!pending && loaded && targets.length > 0 && (
                  <form onSubmit={submit} className="space-y-4">
                    <Field label="Move to">
                      <Select ref={targetRef} value={toTeamId} onChange={(e) => setToTeamId(e.target.value)} required disabled={busy} className="[&_option]:bg-surface [&_option]:text-foreground">
                        <option value="">Choose a team</option>
                        {targets.map((t) => (
                          <option key={t.id} value={t.id}>{t.name} · {t.fill.size} of {t.fill.max} places filled{t.fill.full ? ' · Full' : ''}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Reason">
                      <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} required disabled={busy} />
                    </Field>
                    <DialogFooter>
                      <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
                      <Button type="submit" loading={busy} disabled={busy || !toTeamId || reason.trim().length < 3}>Send request</Button>
                    </DialogFooter>
                  </form>
                )}
              </div>
            </DialogContent>
          </Dialog>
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
