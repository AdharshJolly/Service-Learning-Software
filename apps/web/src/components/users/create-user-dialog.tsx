"use client";

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type CreatedUserResult, type TeamOverviewRow } from '@/lib/api';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { AccountLinkNotice } from './account-link-notice';

type Role = 'STUDENT' | 'FACULTY' | 'ADMIN';
const blank = { name: '', email: '', registerNumber: '', className: '', groupName: '', employeeId: '', teamId: '' };

export function CreateUserDialog({ open, onOpenChange, onCreated }: Readonly<{ open: boolean; onOpenChange: (o: boolean) => void; onCreated: () => void }>) {
  const [role, setRole] = useState<Role>('STUDENT');
  const [form, setForm] = useState(blank);
  const [teams, setTeams] = useState<TeamOverviewRow[]>([]);
  const [teamsError, setTeamsError] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CreatedUserResult | null>(null);

  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const loadTeams = useCallback(() => {
    setTeamsError(false);
    api.getAllTeamOverview()
      .then((all) => setTeams(all.filter((t) => !t.fill.full && t.cycleStatus !== 'COMPLETED')))
      .catch(() => { setTeams([]); setTeamsError(true); });
  }, []);

  useEffect(() => {
    if (!open) return;
    setForm(blank); setRole('STUDENT'); setError(''); setResult(null);
    loadTeams();
  }, [open, loadTeams]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (role === 'STUDENT' && (teamsError || !form.teamId)) { setError('Choose a team first.'); return; }
    setBusy(true); setError('');
    const base = { email: form.email.trim(), name: form.name.trim() };
    try {
      let body: Record<string, unknown> = { role, ...base };
      if (role === 'STUDENT') {
        body = { ...body, registerNumber: form.registerNumber.trim(), className: form.className.trim(), teamId: form.teamId, ...(form.groupName.trim() ? { groupName: form.groupName.trim() } : {}) };
      } else if (role === 'FACULTY') {
        body = { ...body, ...(form.employeeId.trim() ? { employeeId: form.employeeId.trim() } : {}) };
      }
      setResult(await api.createUser(body as Parameters<typeof api.createUser>[0]));
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the account.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Create account" description="The user gets an email to set their own password." size="md">
        {result ? (
          <div className="space-y-4">
            <InlineAlert tone="success">Created {result.user.name} ({result.user.email}).</InlineAlert>
            <AccountLinkNotice who={result.user.email} emailSent={result.emailSent} emailError={result.emailError} link={result.inviteLink} />
            <DialogFooter>
              <Button variant="outline" onClick={() => { setResult(null); setForm(blank); }}>Create another</Button>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <Field label="Role">
              <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                <option value="STUDENT">Student</option>
                <option value="FACULTY">Faculty</option>
                <option value="ADMIN">Admin</option>
              </Select>
            </Field>
            <Field label="Name"><Input value={form.name} onChange={set('name')} required maxLength={255} /></Field>
            <Field label="Email"><Input type="email" value={form.email} onChange={set('email')} required /></Field>
            {role === 'STUDENT' && (
              <>
                <Field label="Register number"><Input value={form.registerNumber} onChange={set('registerNumber')} required maxLength={50} /></Field>
                <Field label="Class"><Input value={form.className} onChange={set('className')} required maxLength={50} /></Field>
                <Field label="Group" optional><Input value={form.groupName} onChange={set('groupName')} maxLength={100} /></Field>
                {teamsError ? (
                  <InlineAlert tone="danger">
                    Could not load teams.{' '}
                    <button type="button" className="underline" onClick={loadTeams}>Try again</button>
                  </InlineAlert>
                ) : (
                  <Field label="Team" description={teams.length === 0 ? 'No team with room. Create a team first.' : 'Only teams with room are listed.'}>
                    <Select value={form.teamId} onChange={set('teamId')} required>
                      <option value="" disabled>Choose a team</option>
                      {teams.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.fill.size}/{t.fill.max}) · {t.cycleName}</option>)}
                    </Select>
                  </Field>
                )}
              </>
            )}
            {role === 'FACULTY' && <Field label="Employee ID" optional><Input value={form.employeeId} onChange={set('employeeId')} maxLength={50} /></Field>}
            {/* Next to the submit button: the form scrolls, so a banner at the top is out of sight after submit. */}
            {error && <InlineAlert tone="danger">{error}</InlineAlert>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
              <Button type="submit" loading={busy} disabled={role === 'STUDENT' && teamsError}>Create and send invite</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
