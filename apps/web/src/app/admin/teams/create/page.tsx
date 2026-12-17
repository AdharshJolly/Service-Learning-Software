"use client";

import { useState, useEffect, useRef, ChangeEvent, ClipboardEvent } from 'react';
import { Download, Upload } from 'lucide-react';
import { api } from '@/lib/api';
import type { BulkResult, Cycle } from '@/lib/api/types';
import { Section } from '@/components/layout/section';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/dialog';
import { PageHeader } from '@/components/layout/page-header';
import { CopyLinkButton } from '@/components/users/copy-link-button';
import { BulkBatchDialog, type BatchChoice } from '@/components/admin/bulk-batch-dialog';
import { BULK_MAX_ROWS } from '@service-learning/validation';
import {
  DEFAULT_SLOTS, applyPaste, blankGrid, buildTeams, checkGrid, clampSlots, collectIssues, columnLabels, countStudents,
  downloadTemplate, hasData, incompleteRows as findIncompleteRows, parseClipboard, pasteSlotsNeeded, readTeamFile, resizeGrid, slotsHoldData,
  type GridRow, type RowIssue,
} from '@/lib/bulk-team-grid';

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
  const [slots, setSlots] = useState(DEFAULT_SLOTS);
  const [maxTeamSize, setMaxTeamSize] = useState(DEFAULT_SLOTS);
  const [grid, setGrid] = useState<GridRow[]>(() => blankGrid(12, DEFAULT_SLOTS));
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [cycleId, setCycleId] = useState('');
  const [busy, setBusy] = useState<'preview' | 'create' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);
  const [lastSave, setLastSave] = useState<BulkResult | null>(null);
  const [previewIssues, setPreviewIssues] = useState(new Map<number, RowIssue>());
  const [selectedIssue, setSelectedIssue] = useState<number | null>(null);
  const [dialog, setDialog] = useState<'preview' | 'create' | null>(null);
  const [batch, setBatch] = useState<BatchChoice | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{ rows: GridRow[]; warnings: string[]; slots: number } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  // Async handlers read the grid and slot count from here, not from the render that started them.
  const latest = useRef({ grid, slots });
  useEffect(() => { latest.current = { grid, slots }; });

  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);

  useEffect(() => {
    api.getCycles()
      .then((d) => {
        const selectable = d.cycles.filter((c) => c.status !== 'COMPLETED');
        setCycles(selectable);
        // Only preselect the current cycle when the selector actually lists it.
        setCycleId((cur) => cur || (selectable.some((c) => c.id === d.currentCycleId) ? d.currentCycleId ?? '' : ''));
      })
      .catch((err: unknown) => setError(err instanceof Error ? `Could not load cycles: ${err.message}` : 'Could not load cycles.'));
  }, []);

  // The member columns follow the saved maximum team size.
  useEffect(() => {
    api.getSettings()
      .then((s) => {
        const max = clampSlots(s.maxTeamSize);
        setMaxTeamSize(s.maxTeamSize);
        // Never drop details the admin already typed: keep the wider grid and let validation flag an oversize team.
        if (slotsHoldData(latest.current.grid, max)) return;
        setSlots(max);
        setGrid((g) => resizeGrid(g, max));
      })
      .catch(() => { /* keep the default number of member columns */ });
  }, []);

  const labels = columnLabels(slots);
  const maxSlots = Math.max(clampSlots(maxTeamSize), slots);

  const clearPreview = () => { setResult(null); };

  const setCell = (r: number, c: number, v: string) => {
    clearPreview();
    const editedId = grid[r]?.id;
    if (editedId !== undefined) setPreviewIssues((previous) => {
      const next = new Map(previous);
      next.delete(editedId);
      return next;
    });
    setGrid((g) => g.map((row, i) => (i === r ? { ...row, cells: row.cells.map((x, j) => (j === c ? v : x)) } : row)));
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>, startRow: number, startCol: number) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    clearPreview();
    const cells = parseClipboard(text, startCol);
    const needed = pasteSlotsNeeded(slots, startCol, cells);
    if (needed > 0) {
      setError(`That paste needs ${needed} member slots but the grid shows ${slots}. Raise “Members per row” and paste again.`);
      return;
    }
    setError(null);
    setPreviewIssues((previous) => {
      const next = new Map(previous);
      for (const row of grid.slice(startRow, startRow + cells.length)) next.delete(row.id);
      return next;
    });
    setGrid((g) => applyPaste(g, slots, startRow, startCol, cells));
  };

  const changeSlots = (value: number) => {
    if (value < slots && slotsHoldData(grid, value)) {
      setError(`Member ${value + 1} onward still have details. Clear those cells before showing fewer members.`);
      return;
    }
    setError(null);
    clearPreview();
    setSlots(value);
    setGrid((g) => resizeGrid(g, value));
  };

  const applyImport = (rows: GridRow[], warnings: string[]) => {
    clearPreview();
    setPreviewIssues(new Map());
    setSelectedIssue(null);
    setGrid(rows.length >= 5 ? rows : [...rows, ...blankGrid(5 - rows.length, slots)]);
    setImportWarnings(warnings);
    setImportError(null);
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportWarnings([]);
    const slotsAtStart = slots;
    setImporting(true);
    const res = await readTeamFile(file, slotsAtStart);
    setImporting(false);
    if (!res.ok) { setImportError(res.error); return; }
    if (latest.current.slots !== slotsAtStart) { setImportError('“Members per row” changed while the file was read. Upload it again.'); return; }
    if (latest.current.grid.some(hasData)) setPendingImport({ rows: res.rows, warnings: res.warnings, slots: slotsAtStart });
    else applyImport(res.rows, res.warnings);
  };

  const incompleteRows = findIncompleteRows(grid, slots);
  const previewReady = result?.dryRun === true && result.summary.teamsOk > 0;
  const filled = countStudents(grid, slots);
  const teamCount = buildTeams(grid, slots).length;
  const rowIssues = grid.flatMap((row, index) => {
    const missing = incompleteRows.includes(index + 1);
    const issue = missing ? {
      column: row.cells[0]?.trim() ? 1 : 0,
      message: row.cells[0]?.trim() ? 'Enter a register number for every member with details.' : 'Enter a team name.',
    } : previewIssues.get(row.id);
    return issue ? [{ id: row.id, number: index + 1, ...issue }] : [];
  });
  const issuesByRow = new Map(rowIssues.map((issue) => [issue.id, issue]));
  const activeIssue = (selectedIssue === null ? undefined : issuesByRow.get(selectedIssue)) ?? rowIssues[0];

  function focusIssue({ id, column }: { id: number; column: number }) {
    setSelectedIssue(id);
    gridRef.current?.querySelector<HTMLInputElement>(`[data-row-id="${id}"][data-column="${column}"]`)?.focus();
  }

  /** Checks the grid, then asks which faculty and group the batch uses. */
  const start = (action: 'preview' | 'create') => {
    if (busy || (action === 'create' && !previewReady)) return;
    if (incompleteRows.length) return setError('Fix the incomplete rows first.');
    if (!cycleId) return setError('Choose a cycle first.');
    if (teamCount === 0) return setError('Add at least one team with a member register number.');
    if (filled > BULK_MAX_ROWS) return setError(`At most ${BULK_MAX_ROWS} students per submit. You have ${filled}.`);
    const invalid = checkGrid(grid, slots, maxTeamSize);
    if (invalid.size > 0) {
      setPreviewIssues(invalid);
      const first = invalid.entries().next().value;
      if (first) focusIssue({ id: first[0], column: first[1].column });
      return;
    }
    setError(null);
    setDialog(action);
  };

  const submit = async (action: 'preview' | 'create', choice: BatchChoice) => {
    const dryRun = action === 'preview';
    setDialog(null);
    setBatch(choice);
    setBusy(action);
    setError(null);
    try {
      const res = await api.bulkSetup({ cycleId, faculty: choice.faculty, group: choice.group, teams: buildTeams(grid, slots) }, dryRun);
      setResult(res);
      setPreviewIssues(collectIssues(grid, slots, res));
      if (!dryRun) {
        // A save that wrote nothing must not replace the earlier successful result and its invite links.
        if (res.teams.some((t) => t.status === 'OK')) setLastSave(res);
        // Keep only the rows of teams that were NOT saved, so a retry cannot create anything twice.
        const saved = new Set(res.teams.filter((t) => t.status === 'OK').map((t) => t.name.toLowerCase()));
        setGrid((g) => {
          const left = g.filter((r) => !saved.has((r.cells[0] ?? '').trim().toLowerCase()) || !hasData(r));
          return left.length ? left : blankGrid(5, slots);
        });
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(null);
    }
  };

  const committed = result && !result.dryRun;
  const createdTeams = result?.teams.filter((team) => team.status === 'OK' && team.teamCreated).length ?? 0;

  return (
    <div className="space-y-2 pb-20">
      <PageHeader
        title="Bulk team setup"
        description="One row per team: the team name, then each member’s register number, name and email. Paste from Excel or upload a spreadsheet. You choose the faculty and group when you preview."
      />

      <Section title="Cycle" description="Teams are created in this cycle">
        <div className="max-w-md space-y-3">
          <Field label="Service learning cycle">
            <Select disabled={busy !== null} value={cycleId} onChange={(e) => { setCycleId(e.target.value); setResult(null); setLastSave(null); setPreviewIssues(new Map()); }}>
              <option value="">Select a cycle...</option>
              {cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        </div>
      </Section>

      <Section title="Teams" description={`${teamCount} ${teamCount === 1 ? 'team' : 'teams'}, ${filled} ${filled === 1 ? 'member' : 'members'}. Paste from Excel into any cell.`}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label="Members per row" className="w-40">
            <Select disabled={busy !== null || importing} value={String(slots)} onChange={(e) => changeSlots(Number(e.target.value))}>
              {Array.from({ length: maxSlots }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </Field>
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void downloadTemplate(slots)}>
            <Download className="h-4 w-4" aria-hidden="true" /> Download template
          </Button>
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
            <Upload className="h-4 w-4" aria-hidden="true" /> Upload Excel
          </Button>
          <input ref={fileRef} type="file" hidden accept=".xlsx,.csv" aria-label="Upload Excel or CSV file" onChange={(e) => void onFile(e)} />
        </div>
        {importError && <InlineAlert tone="danger" className="mb-3">{importError}</InlineAlert>}
        {importWarnings.length > 0 && (
          <InlineAlert tone="warning" className="mb-3" title="Some columns were skipped">
            {importWarnings.slice(0, 5).join(' ')}{importWarnings.length > 5 ? ` and ${importWarnings.length - 5} more.` : ''}
          </InlineAlert>
        )}
        {rowIssues.length > 0 && (
          <section className="mb-4 rounded-lg border border-warning-border bg-warning-subtle p-3" aria-label="Rows to check">
            <p className="mb-2 text-sm font-semibold text-warning-text">{rowIssues.length} {rowIssues.length === 1 ? 'row needs' : 'rows need'} attention</p>
            <ul className="flex max-h-32 flex-wrap gap-2 overflow-auto">
              {rowIssues.map((issue) => (
                <li key={issue.id}>
                  <Button variant="outline" size="sm" onClick={() => focusIssue(issue)} aria-describedby={`bulk-issue-${issue.id}`}>Row {issue.number}</Button>
                  <span className="sr-only" id={`bulk-issue-${issue.id}`}>{issue.message}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {activeIssue && <output className="mb-3 block text-sm text-foreground-muted">Row {activeIssue.number}: {activeIssue.message}</output>}
        <section ref={gridRef} aria-label="Team entry grid" className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-max border-collapse text-left text-sm">
            <caption className="sr-only">Teams to set up, one row per team</caption>
            <thead className="border-b border-border bg-surface-sunken text-caption text-foreground-muted">
              <tr>
                <th scope="col" className="w-8 border-r border-border px-1 py-3 text-center">#</th>
                {labels.map((c) => <th key={c} scope="col" className="border-r border-border px-4 py-3 font-semibold">{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {grid.map((row, ri) => (
                <tr key={row.id} className="border-b border-border hover:bg-hover">
                  <td className="tabular border-r border-border px-1 py-2 text-center text-foreground-muted">{ri + 1}</td>
                  {row.cells.map((cell, ci) => (
                    <td key={labels[ci]} className="border-r border-border p-0">
                      <input
                        type="text"
                        aria-label={`Row ${ri + 1} ${labels[ci]}`}
                        data-row-id={row.id}
                        data-column={ci}
                        className="h-full min-h-[44px] w-full min-w-[9rem] bg-transparent px-3 py-2 transition-colors duration-fast focus:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:min-h-[40px]"
                        disabled={busy !== null}
                        aria-invalid={previewIssues.get(row.id)?.column === ci || (incompleteRows.includes(ri + 1) && issuesByRow.get(row.id)?.column === ci) || undefined}
                        aria-describedby={issuesByRow.get(row.id)?.column === ci ? `bulk-issue-${row.id}` : undefined}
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
        </section>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setGrid((g) => [...g, ...blankGrid(5, slots)])}>Add more rows</Button>
        </div>
      </Section>

      <div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] lg:bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-4 py-3 sm:mx-0">
        {incompleteRows.length > 0 && <output className="block text-sm text-danger-text">Complete rows {incompleteRows.join(', ')}: each needs a team name and a register number for every member.</output>}
        <span className="text-sm text-foreground-muted">Preview first. Nothing is saved until you create.</span>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => start('preview')} loading={busy === 'preview'} disabled={busy !== null || incompleteRows.length > 0}>Preview</Button>
          <Button onClick={() => start('create')} loading={busy === 'create'} disabled={busy !== null || !previewReady || incompleteRows.length > 0}>Create teams</Button>
        </div>
      </div>

      <BulkBatchDialog
        open={dialog !== null}
        onOpenChange={(open) => { if (!open) setDialog(null); }}
        cycleId={cycleId}
        action={dialog ?? 'preview'}
        initial={batch}
        teamCount={teamCount}
        onConfirm={(choice) => { if (dialog) void submit(dialog, choice); }}
      />

      <ConfirmDialog
        open={pendingImport !== null}
        onOpenChange={(open) => { if (!open) setPendingImport(null); }}
        title="Replace the grid?"
        description="The grid already has details. Importing this file replaces everything in it."
        confirmLabel="Replace grid"
        onConfirm={() => {
          if (pendingImport?.slots === latest.current.slots) applyImport(pendingImport.rows, pendingImport.warnings);
          else if (pendingImport) setImportError('“Members per row” changed before you confirmed. Upload the file again.');
          setPendingImport(null);
        }}
      />

      {lastSave && !committed && (
        <details className="rounded-lg border border-border bg-surface p-3">
          <summary className="cursor-pointer font-semibold">Last save · {lastSave.summary.teamsOk} teams saved</summary>
          <ul className="mt-2 space-y-1 text-sm text-foreground-muted">
            {lastSave.teams.map((team) => <li key={team.name}>{team.name} · {teamOutcome(team)}</li>)}
          </ul>
          {lastSave.teams.some((team) => team.faculty?.invite || team.rows.some((row) => row.invite)) &&
            <Button className="mt-3" variant="outline" size="sm" onClick={() => downloadInviteCsv(lastSave)}>Download invite links (CSV)</Button>}
        </details>
      )}

      {result && (
        <div ref={resultRef} tabIndex={-1} className="scroll-mt-4">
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
          {committed && (
            <p className="mb-4 text-sm font-semibold">
              {createdTeams} {createdTeams === 1 ? 'new team' : 'new teams'} created · {result.summary.teamsOk - createdTeams} existing teams updated · {result.summary.teamsSkipped} skipped
            </p>
          )}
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
        </div>
      )}
    </div>
  );
}
