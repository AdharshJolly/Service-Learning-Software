"use client";

import { useState, useEffect, ClipboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import type { BulkResult, Cycle } from '@/lib/api/types';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { ArrowLeft, CheckCircle2, Download, Eye } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';

const COLS = ['Team', 'Register no', 'Name', 'Email', 'Class', 'Group (optional)', 'Faculty email', 'Faculty name'];
const MAX_ROWS = 300;
const blankRow = () => Array<string>(COLS.length).fill('');
const blankGrid = (n: number) => Array.from({ length: n }, blankRow);

/** One request body from the filled rows: rows with the same team name are one team; the faculty comes from any row of the team. */
function buildTeams(grid: string[][]) {
  const teams = new Map<string, { name: string; faculty?: { email: string; name?: string }; students: Record<string, string>[] }>();
  for (const r of grid) {
    const [team, reg, name, email, cls, group, fEmail, fName] = r.map((c) => c.trim());
    if (!team || !reg) continue;
    const key = team.toLowerCase();
    const t = teams.get(key) ?? { name: team, students: [] };
    if (fEmail && !t.faculty) t.faculty = fName ? { email: fEmail, name: fName } : { email: fEmail };
    t.students.push({ registerNumber: reg, name: name ?? '', email: email ?? '', className: cls ?? '', groupName: group ?? '' });
    teams.set(key, t);
  }
  return Array.from(teams.values());
}

function downloadInviteCsv(result: BulkResult) {
  const lines = ['team,register_no,email,sent,link'];
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  for (const t of result.teams) {
    if (t.faculty?.invite) lines.push([q(t.name), q('faculty'), q(t.faculty.email), String(t.faculty.invite.sent), q(t.faculty.invite.link)].join(','));
    for (const r of t.rows) if (r.invite) lines.push([q(t.name), q(r.registerNumber), q(r.email ?? ''), String(r.invite.sent), q(r.invite.link)].join(','));
  }
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'invite-links.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export default function BulkCreateTeamsPage() {
  const router = useRouter();
  const [grid, setGrid] = useState<string[][]>(blankGrid(12));
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [cycleId, setCycleId] = useState('');
  const [busy, setBusy] = useState<'preview' | 'create' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);

  useEffect(() => {
    api.getCycles()
      .then((d) => setCycles(d.cycles.filter((c) => c.status !== 'COMPLETED')))
      .catch((err: unknown) => setError(err instanceof Error ? `Could not load cycles: ${err.message}` : 'Could not load cycles.'));
  }, []);

  const setCell = (r: number, c: number, v: string) => {
    setResult(null); // an edited grid invalidates the preview
    setGrid((g) => g.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)));
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>, startRow: number, startCol: number) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    setResult(null);
    const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
    setGrid((g) => {
      const next = g.map((r) => [...r]);
      lines.forEach((line, i) => {
        while (next.length <= startRow + i) next.push(blankRow());
        line.split('\t').forEach((cell, j) => {
          if (startCol + j < COLS.length) next[startRow + i]![startCol + j] = cell.trim();
        });
      });
      return next;
    });
  };

  const filled = grid.filter((r) => r[0]?.trim() && r[1]?.trim()).length;

  const submit = async (dryRun: boolean) => {
    if (!cycleId) return setError('Choose a cycle first.');
    const teams = buildTeams(grid);
    if (teams.length === 0) return setError('Add at least one row with a team and a register number.');
    if (filled > MAX_ROWS) return setError(`At most ${MAX_ROWS} students per submit; you have ${filled}.`);
    setBusy(dryRun ? 'preview' : 'create');
    setError(null);
    try {
      const res = await api.bulkSetup({ cycleId, teams }, dryRun);
      setResult(res);
      if (!dryRun) {
        // Keep only the rows of teams that were NOT saved, so a retry cannot create anything twice.
        const saved = new Set(res.teams.filter((t) => t.status === 'OK').map((t) => t.name.toLowerCase()));
        setGrid((g) => {
          const left = g.filter((r) => !saved.has((r[0] ?? '').trim().toLowerCase()) || !(r[1] ?? '').trim());
          return left.length ? left : blankGrid(5);
        });
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(null);
    }
  };

  const committed = result && !result.dryRun;

  return (
    <div className="space-y-6 pb-20">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/dashboard')} className="-ml-3">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader
        title="Bulk team setup"
        description="Paste one row per student. Rows with the same team name form one team. New students get an invite email; existing students need only a register number."
      />

      <Card className="space-y-4 p-4">
        <Field label="Service Learning Cycle">
          <Select value={cycleId} onChange={(e) => { setCycleId(e.target.value); setResult(null); }}>
            <option value="">Select a cycle...</option>
            {cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      </Card>

      <Card className="overflow-hidden">
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-max border-collapse text-left text-sm">
            <caption className="sr-only">Students to set up, one row per student</caption>
            <thead className="border-b border-border bg-surface-sunken text-caption uppercase text-foreground-muted">
              <tr>
                <th scope="col" className="w-8 border-r border-border px-1 py-3 text-center">#</th>
                {COLS.map((c) => <th key={c} scope="col" className="border-r border-border px-4 py-3 font-semibold tracking-wider">{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {grid.map((row, ri) => (
                <tr key={ri} className="border-b border-border hover:bg-hover">
                  <td className="border-r border-border px-1 py-2 text-center text-foreground-muted">{ri + 1}</td>
                  {row.map((cell, ci) => (
                    <td key={ci} className="border-r border-border p-0">
                      <input
                        type="text"
                        aria-label={`Row ${ri + 1} ${COLS[ci]}`}
                        className="h-full min-h-[44px] w-full min-w-[9rem] bg-transparent px-3 py-2 transition-colors duration-fast focus:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:min-h-[40px]"
                        value={cell}
                        onChange={(e) => setCell(ri, ci, e.target.value)}
                        onPaste={(e) => handlePaste(e, ri, ci)}
                        placeholder={ri === 0 && ci === 0 ? 'Paste from Excel here...' : ''}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-sunken p-4">
          <Button variant="outline" size="sm" onClick={() => setGrid((g) => [...g, ...blankGrid(5)])}>+ Add more rows</Button>
          <span className="text-sm text-foreground-muted">{filled} student rows</span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => submit(true)} loading={busy === 'preview'} disabled={busy !== null}>
              <Eye className="h-4 w-4" aria-hidden="true" />
              Preview
            </Button>
            <Button onClick={() => submit(false)} loading={busy === 'create'} disabled={busy !== null}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Create
            </Button>
          </div>
        </div>
      </Card>

      {result && (
        <Card className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{committed ? 'Result' : 'Preview (nothing saved yet)'}</h2>
            {committed && result.teams.some((t) => t.rows.some((r) => r.invite) || t.faculty?.invite) && (
              <Button variant="outline" size="sm" onClick={() => downloadInviteCsv(result)}>
                <Download className="h-4 w-4" aria-hidden="true" />
                Download invite links (CSV)
              </Button>
            )}
          </div>
          <p className="text-sm text-foreground-muted">
            {result.summary.teamsOk} teams {committed ? 'saved' : 'ready'}, {result.summary.teamsSkipped} skipped; {result.summary.usersCreated} accounts {committed ? 'created' : 'to create'}, {result.summary.studentsPlaced} students placed, {result.summary.rowErrors} row errors.
            {committed && ` Invites: ${result.summary.invitesSent} sent, ${result.summary.invitesNotSent} not sent (use the CSV).`}
          </p>
          {result.teams.map((t) => (
            <div key={t.name} className="rounded-md border border-border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-sunken px-4 py-2">
                <span className="font-medium">{t.name} <span className="text-foreground-muted">({t.status === 'OK' ? (t.teamCreated ? 'new team' : 'existing team') : 'skipped, nothing saved'})</span></span>
                {t.fill && (
                  <span className="text-sm text-foreground-muted">
                    {t.fill.size} / {t.fill.max}{t.fill.incomplete ? ` · below minimum of ${t.fill.min}` : ''}{t.fill.overLimit ? ' · over limit' : ''}
                  </span>
                )}
              </div>
              {t.errors.map((e, i) => <p key={i} className="px-4 py-2 text-sm text-danger">{e.message}</p>)}
              {t.faculty && <p className="px-4 py-2 text-sm">Faculty {t.faculty.email}: {t.faculty.status === 'ERROR' || t.faculty.status === 'SKIPPED' ? t.faculty.message : t.faculty.status === 'CREATED_USER' ? 'new account' : 'existing'}</p>}
              <table className="w-full text-left text-sm">
                <tbody>
                  {t.rows.map((r, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="px-4 py-2">{r.registerNumber}</td>
                      <td className="px-4 py-2">{r.status === 'CREATED_USER' ? 'New account' : r.status === 'REUSED' ? 'Existing student' : r.status === 'SKIPPED' ? 'Not saved' : 'Error'}</td>
                      <td className="px-4 py-2 text-foreground-muted">
                        {r.message}
                        {r.invite && (r.invite.sent ? ' Invite sent.' : ` Invite not sent${r.invite.error ? `: ${r.invite.error}` : ''}.`)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {r.invite && !r.invite.sent && (
                          <Button variant="ghost" size="sm" onClick={() => navigator.clipboard?.writeText(r.invite!.link)}>Copy link</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
