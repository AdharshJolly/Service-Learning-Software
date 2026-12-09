"use client";

import { useState, useEffect, ClipboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import type { BulkResult, Cycle } from '@/lib/api/types';
import { Section } from '@/components/layout/section';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { PageHeader } from '@/components/layout/page-header';
import { CopyLinkButton } from '@/components/users/copy-link-button';

const COLS = ['Team', 'Register no', 'Name', 'Email', 'Class', 'Group (optional)', 'Faculty email', 'Faculty name'];
const MAX_ROWS = 300;

/** A grid row carries its own id so React keeps the right inputs when rows are removed after a save. */
type GridRow = { id: number; cells: string[] };
let nextRowId = 0;
const blankRow = (): GridRow => ({ id: nextRowId++, cells: new Array<string>(COLS.length).fill('') });
const blankGrid = (n: number) => Array.from({ length: n }, blankRow);

/** One request body from the filled rows: rows with the same team name are one team; the faculty comes from any row of the team. */
function buildTeams(grid: GridRow[]) {
  const teams = new Map<string, { name: string; faculty?: { email: string; name?: string }; students: Record<string, string>[] }>();
  for (const r of grid) {
    const [team, reg, name, email, cls, group, fEmail, fName] = r.cells.map((c) => c.trim());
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

type BulkTeam = BulkResult['teams'][number];

const ROW_STATUS_LABEL: Record<string, string> = {
  CREATED_USER: 'New account',
  REUSED: 'Existing student',
  SKIPPED: 'Not saved',
};

/** Pairs each result row with a stable key; the same register number can repeat, so an occurrence count keeps keys unique. */
function keyedRows(rows: BulkTeam['rows']): { key: string; row: BulkTeam['rows'][number] }[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = `${row.registerNumber}|${row.message ?? ''}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}|${n}`, row };
  });
}

function teamOutcome(t: BulkTeam): string {
  if (t.status !== 'OK') return 'skipped, nothing saved';
  return t.teamCreated ? 'new team' : 'existing team';
}

function facultyOutcome(f: NonNullable<BulkTeam['faculty']>): string {
  if (f.status === 'ERROR' || f.status === 'SKIPPED') return f.message ?? '';
  return f.status === 'CREATED_USER' ? 'new account' : 'existing';
}

function inviteNote(invite: { sent: boolean; error?: string | null }): string {
  if (invite.sent) return ' Invite sent.';
  const reason = invite.error ? `: ${invite.error}` : '';
  return ` Invite not sent${reason}.`;
}

export default function BulkCreateTeamsPage() {
  const router = useRouter();
  const [grid, setGrid] = useState<GridRow[]>(() => blankGrid(12));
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
    setGrid((g) => g.map((row, i) => (i === r ? { ...row, cells: row.cells.map((x, j) => (j === c ? v : x)) } : row)));
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>, startRow: number, startCol: number) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    setResult(null);
    const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
    setGrid((g) => {
      const next = g.map((r) => ({ ...r, cells: [...r.cells] }));
      lines.forEach((line, i) => {
        while (next.length <= startRow + i) next.push(blankRow());
        line.split('\t').forEach((cell, j) => {
          if (startCol + j < COLS.length) next[startRow + i]!.cells[startCol + j] = cell.trim();
        });
      });
      return next;
    });
  };

  const incompleteRows = grid.flatMap((row, index) =>
    row.cells.some((cell) => cell.trim()) && (!row.cells[0]?.trim() || !row.cells[1]?.trim()) ? [index + 1] : []
  );
  const previewReady = result?.dryRun === true && result.summary.teamsOk > 0;
  const filled = grid.filter((r) => r.cells[0]?.trim() && r.cells[1]?.trim()).length;

  const submit = async (dryRun: boolean) => {
    if (busy || (!dryRun && !previewReady)) return;
    if (incompleteRows.length) return setError('Enter a team and register number for each incomplete row.');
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
          const left = g.filter((r) => !saved.has((r.cells[0] ?? '').trim().toLowerCase()) || !(r.cells[1] ?? '').trim());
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
    <div className="space-y-2 pb-20">
      <PageHeader
        title="Bulk team setup"
        description="Paste one row per student. Rows with the same team name form one team. New students get an invite email; existing students need only a register number."
      />

      <Section title="Cycle" description="Teams are created in this cycle">
        <div className="max-w-md space-y-3">
          <Field label="Service learning cycle">
            <Select disabled={busy !== null} value={cycleId} onChange={(e) => { setCycleId(e.target.value); setResult(null); }}>
              <option value="">Select a cycle...</option>
              {cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        </div>
      </Section>

      <Section title="Students" description={`${filled} student ${filled === 1 ? 'row' : 'rows'} filled. Paste from Excel into any cell.`}>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-max border-collapse text-left text-sm">
            <caption className="sr-only">Students to set up, one row per student</caption>
            <thead className="border-b border-border bg-surface-sunken text-caption text-foreground-muted">
              <tr>
                <th scope="col" className="w-8 border-r border-border px-1 py-3 text-center">#</th>
                {COLS.map((c) => <th key={c} scope="col" className="border-r border-border px-4 py-3 font-semibold">{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {grid.map((row, ri) => (
                <tr key={row.id} className="border-b border-border hover:bg-hover">
                  <td className="tabular border-r border-border px-1 py-2 text-center text-foreground-muted">{ri + 1}</td>
                  {row.cells.map((cell, ci) => (
                    <td key={COLS[ci]} className="border-r border-border p-0">
                      <input
                        type="text"
                        aria-label={`Row ${ri + 1} ${COLS[ci]}`}
                        className="h-full min-h-[44px] w-full min-w-[9rem] bg-transparent px-3 py-2 transition-colors duration-fast focus:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:min-h-[40px]"
                        disabled={busy !== null}
                        aria-invalid={ci < 2 && incompleteRows.includes(ri + 1) && !cell.trim() ? true : undefined}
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
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setGrid((g) => [...g, ...blankGrid(5)])}>Add more rows</Button>
        </div>
      </Section>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-4 py-3 sm:mx-0">
        {incompleteRows.length > 0 && <output className="block text-sm text-danger-text">Add a team and register number in rows {incompleteRows.join(', ')}.</output>}
        <span className="text-sm text-foreground-muted">Preview first. Nothing is saved until you create.</span>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => submit(true)} loading={busy === 'preview'} disabled={busy !== null || incompleteRows.length > 0}>Preview</Button>
          <Button onClick={() => submit(false)} loading={busy === 'create'} disabled={busy !== null || !previewReady || incompleteRows.length > 0}>Create teams</Button>
        </div>
      </div>

      {result && (
        <Section
          title={committed ? 'Result' : 'Preview'}
          description={committed ? undefined : 'Nothing saved yet'}
          actions={committed && result.teams.some((t) => t.rows.some((r) => r.invite) || t.faculty?.invite) ? (
            <Button variant="outline" size="sm" onClick={() => downloadInviteCsv(result)}>Download invite links (CSV)</Button>
          ) : undefined}
        >
          <p className="mb-4 max-w-prose text-sm text-foreground-muted">
            {result.summary.teamsOk} teams {committed ? 'saved' : 'ready'}, {result.summary.teamsSkipped} skipped; {result.summary.usersCreated} accounts {committed ? 'created' : 'to create'}, {result.summary.studentsPlaced} students placed, {result.summary.rowErrors} row errors.
            {committed && ` Invites: ${result.summary.invitesSent} sent, ${result.summary.invitesNotSent} not sent (use the CSV).`}
          </p>
          <div className="space-y-6">
            {result.teams.map((t) => (
              <div key={t.name}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2">
                  <h3 className="text-h3 text-foreground">{t.name} <span className="text-sm font-normal text-foreground-muted">({teamOutcome(t)})</span></h3>
                  {t.fill && (
                    <span className="tabular text-sm text-foreground-muted">
                      {t.fill.size} / {t.fill.max}{t.fill.incomplete ? `, below minimum of ${t.fill.min}` : ''}{t.fill.overLimit ? ', over limit' : ''}
                    </span>
                  )}
                </div>
                {t.errors.map((e) => <p key={e.message} className="py-1 text-sm text-danger-text">{e.message}</p>)}
                {t.faculty && (
                  <div className="flex items-center justify-between gap-3 py-1 text-sm">
                    <p>Faculty {t.faculty.email}: {facultyOutcome(t.faculty)}{t.faculty.invite && inviteNote(t.faculty.invite)}</p>
                    {t.faculty.invite && !t.faculty.invite.sent && <CopyLinkButton variant="ghost" link={t.faculty.invite.link} />}
                  </div>
                )}
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-left text-sm">
                    <tbody className="divide-y divide-border">
                      {keyedRows(t.rows).map(({ key, row: r }) => (
                        <tr key={key}>
                          <td className="tabular px-3 py-2">{r.registerNumber}</td>
                          <td className="px-3 py-2">{ROW_STATUS_LABEL[r.status] ?? 'Error'}</td>
                          <td className="px-3 py-2 text-foreground-muted">
                            {r.message}
                            {r.invite && inviteNote(r.invite)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {r.invite && !r.invite.sent && (
                              <CopyLinkButton variant="ghost" link={r.invite.link} />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

