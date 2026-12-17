import { bulkStudentRowSchema, bulkTeamSchema } from '@service-learning/validation';
import type { BulkResult } from '@/lib/api/types';

/** Each member slot has these three cells, in this order. */
export const MEMBER_FIELDS = ['Register no', 'Name', 'Email'] as const;
const FIELDS_PER_MEMBER = MEMBER_FIELDS.length;
export const MIN_SLOTS = 1;
export const MAX_SLOTS = 12;
export const DEFAULT_SLOTS = 4;
export const MAX_IMPORT_ROWS = 100;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/** A grid row carries its own id so React keeps the right inputs when rows are removed after a save. */
export type GridRow = { id: number; cells: string[] };
export type RowIssue = { column: number; message: string };

let nextRowId = 0;
export const cellCount = (slots: number) => 1 + slots * FIELDS_PER_MEMBER;
export const blankRow = (slots: number): GridRow => ({ id: nextRowId++, cells: new Array<string>(cellCount(slots)).fill('') });
export const blankGrid = (rows: number, slots: number) => Array.from({ length: rows }, () => blankRow(slots));

export function clampSlots(n: number) {
  if (!Number.isFinite(n)) return DEFAULT_SLOTS;
  return Math.min(MAX_SLOTS, Math.max(MIN_SLOTS, Math.floor(n)));
}

export function columnLabels(slots: number): string[] {
  const labels = ['Team'];
  for (let m = 1; m <= slots; m++) for (const f of MEMBER_FIELDS) labels.push(`Member ${m} ${f}`);
  return labels;
}

/** Column of member `m` (0-based) field `f` (0-based). */
const columnOf = (m: number, f: number) => 1 + m * FIELDS_PER_MEMBER + f;

export const hasData = (row: GridRow) => row.cells.some((c) => c.trim());

/** True when any row holds data in a member slot at or beyond `slots`. */
export function slotsHoldData(grid: GridRow[], slots: number) {
  const limit = cellCount(slots);
  return grid.some((row) => row.cells.slice(limit).some((c) => c.trim()));
}

/** Resizes every row to `slots` member slots; data in removed slots is dropped (callers check slotsHoldData first). */
export function resizeGrid(grid: GridRow[], slots: number): GridRow[] {
  const size = cellCount(slots);
  return grid.map((row) => ({
    ...row,
    cells: row.cells.length >= size ? row.cells.slice(0, size) : [...row.cells, ...new Array<string>(size - row.cells.length).fill('')],
  }));
}

type Member = { registerNumber: string; name: string; email: string; slot: number };

function membersOf(row: GridRow, slots: number): Member[] {
  const out: Member[] = [];
  for (let m = 0; m < slots; m++) {
    const [registerNumber = '', name = '', email = ''] = [0, 1, 2].map((f) => (row.cells[columnOf(m, f)] ?? '').trim());
    if (registerNumber || name || email) out.push({ registerNumber, name, email, slot: m });
  }
  return out;
}

/** The request body's teams: one per row with a team name and at least one register number. */
export function buildTeams(grid: GridRow[], slots: number) {
  const teams: { name: string; students: { registerNumber: string; name: string; email: string }[] }[] = [];
  for (const row of grid) {
    const name = (row.cells[0] ?? '').trim();
    const students = membersOf(row, slots).filter((m) => m.registerNumber).map(({ registerNumber, name: n, email }) => ({ registerNumber, name: n, email }));
    if (name && students.length) teams.push({ name, students });
  }
  return teams;
}

export function countStudents(grid: GridRow[], slots: number) {
  return grid.reduce((sum, row) => sum + membersOf(row, slots).filter((m) => m.registerNumber).length, 0);
}

/**
 * Problems the server would also reject, found before anything is sent.
 * One issue per row (the first), pointing at the cell to fix.
 */
export function checkGrid(grid: GridRow[], slots: number, maxTeamSize: number): Map<number, RowIssue> {
  const issues = new Map<number, RowIssue>();
  const seenTeams = new Map<string, number>();
  for (const row of grid) {
    if (!hasData(row)) continue;
    const team = (row.cells[0] ?? '').trim();
    const members = membersOf(row, slots);
    const fail = (column: number, message: string) => { if (!issues.has(row.id)) issues.set(row.id, { column, message }); };

    if (!team) { fail(0, 'Enter a team name.'); continue; }
    if (!bulkTeamSchema.shape.name.safeParse(team).success) { fail(0, 'Use 255 characters or fewer for the team name.'); continue; }
    if (members.length === 0) { fail(columnOf(0, 0), 'Add at least one member.'); continue; }

    const key = team.toLowerCase();
    if (seenTeams.has(key)) { fail(0, `Team name repeats row ${seenTeams.get(key)}. Use each team name once.`); continue; }
    seenTeams.set(key, grid.indexOf(row) + 1);

    const missing = members.find((m) => !m.registerNumber);
    if (missing) { fail(columnOf(missing.slot, 0), `Member ${missing.slot + 1} needs a register number.`); continue; }
    if (members.length > maxTeamSize) { fail(columnOf(members[maxTeamSize]!.slot, 0), `A team can have at most ${maxTeamSize} members.`); continue; }

    const registers = new Set<string>();
    for (const m of members) {
      const reg = m.registerNumber.toLowerCase();
      if (registers.has(reg)) { fail(columnOf(m.slot, 0), `Member ${m.slot + 1} repeats a register number in this team.`); break; }
      registers.add(reg);
      const parsed = bulkStudentRowSchema.safeParse({ registerNumber: m.registerNumber, name: m.name, email: m.email });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const f = ['registerNumber', 'name', 'email'].indexOf(String(issue?.path[0]));
        fail(columnOf(m.slot, Math.max(0, f)), issue?.message ?? 'Check this member’s details.');
        break;
      }
    }
  }
  repeatedRegisters(grid, slots).forEach((issue, id) => { if (!issues.has(id)) issues.set(id, issue); });
  return issues;
}

/** Whether row-level validation has found a student that appears across rows (the server rejects the same register in two teams). */
function repeatedRegisters(grid: GridRow[], slots: number): Map<number, RowIssue> {
  const issues = new Map<number, RowIssue>();
  const seen = new Map<string, number>();
  grid.forEach((row, index) => {
    if (!(row.cells[0] ?? '').trim()) return;
    for (const m of membersOf(row, slots)) {
      if (!m.registerNumber) continue;
      const key = m.registerNumber.toLowerCase();
      const first = seen.get(key);
      if (first !== undefined && first !== index) {
        if (!issues.has(row.id)) issues.set(row.id, { column: columnOf(m.slot, 0), message: `Register number ${m.registerNumber} is already in row ${first + 1}. A student can be in one team.` });
      } else seen.set(key, index);
    }
  });
  return issues;
}

/** Rows that need attention before sending, as the page lists them. */
export function incompleteRows(grid: GridRow[], slots: number): number[] {
  return grid.flatMap((row, index) => {
    if (!hasData(row)) return [];
    const team = (row.cells[0] ?? '').trim();
    const members = membersOf(row, slots);
    return !team || members.length === 0 || members.some((m) => !m.registerNumber) ? [index + 1] : [];
  });
}

function memberColumn(code: string | undefined, member: Member | undefined, message: string | undefined) {
  const slot = member?.slot ?? 0;
  if (code === 'MISSING_FIELDS') {
    if (!member?.name) return columnOf(slot, 1);
    if (!member.email) return columnOf(slot, 2);
  }
  if (code?.includes('EMAIL') || /email/i.test(message ?? '')) return columnOf(slot, 2);
  return columnOf(slot, 0);
}

/** Maps a preview/save result back to the grid rows so each problem points at a cell. */
export function collectIssues(grid: GridRow[], slots: number, result: BulkResult): Map<number, RowIssue> {
  const issues = new Map<number, RowIssue>();
  for (const team of result.teams) {
    const row = grid.find((r) => (r.cells[0] ?? '').trim().toLowerCase() === team.name.trim().toLowerCase());
    if (!row) continue;
    const members = membersOf(row, slots);
    for (const student of team.rows) {
      if (student.status !== 'ERROR' || issues.has(row.id)) continue;
      const member = members.find((m) => m.registerNumber.toLowerCase() === student.registerNumber.trim().toLowerCase());
      issues.set(row.id, { column: memberColumn(student.code, member, student.message), message: student.message ?? 'Check this member’s details.' });
    }
    if (!issues.has(row.id) && team.errors.length) issues.set(row.id, { column: 0, message: team.errors.map(({ message }) => message).join(' ') });
  }
  return issues;
}

// ---------- Paste ----------

const isHeaderLine = (line: string) => /^team(\s*name)?$/i.test((line.split('\t')[0] ?? '').trim());

/** Splits clipboard text (Excel copies tab/newline separated) into rows of cells. */
export function parseClipboard(text: string): string[][] {
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines.length > 1 && lines[0] !== undefined && isHeaderLine(lines[0])) lines.shift();
  return lines.map((line) => line.split('\t').map((c) => c.trim()));
}

/** Writes pasted cells into the grid starting at a cell; extra rows are added, cells beyond the last column are dropped. */
export function applyPaste(grid: GridRow[], slots: number, startRow: number, startCol: number, cells: string[][]): GridRow[] {
  const next = grid.map((r) => ({ ...r, cells: [...r.cells] }));
  const width = cellCount(slots);
  cells.forEach((line, i) => {
    while (next.length <= startRow + i) next.push(blankRow(slots));
    line.forEach((cell, j) => {
      if (startCol + j < width) next[startRow + i]!.cells[startCol + j] = cell;
    });
  });
  return next;
}

// ---------- Excel / CSV import ----------

export type ImportResult =
  | { ok: true; rows: GridRow[]; warnings: string[] }
  | { ok: false; error: string };

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const REGISTER_NAMES = new Set(['registerno', 'registernumber', 'regno', 'regnumber', 'register', 'registration', 'registrationno', 'registrationnumber', 'rollno', 'rollnumber']);
const NAME_NAMES = new Set(['name', 'studentname', 'membername', 'fullname']);
const EMAIL_NAMES = new Set(['email', 'emailid', 'emailaddress', 'mail', 'mailid']);
const TEAM_NAMES = new Set(['team', 'teamname']);

export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return String(value).trim();
}

type ColumnTarget = { kind: 'team' } | { kind: 'member'; member: number; field: 0 | 1 | 2 };

function matchHeader(header: string): ColumnTarget | null {
  const key = normalize(header);
  if (TEAM_NAMES.has(key)) return { kind: 'team' };
  const m = /^member(\d+)(.*)$/.exec(key);
  if (!m) return null;
  const member = Number(m[1]);
  const rest = m[2] ?? '';
  if (member < 1) return null;
  if (REGISTER_NAMES.has(rest)) return { kind: 'member', member, field: 0 };
  if (NAME_NAMES.has(rest)) return { kind: 'member', member, field: 1 };
  if (EMAIL_NAMES.has(rest)) return { kind: 'member', member, field: 2 };
  return null;
}

/** Turns spreadsheet rows (first row = headers) into grid rows, matching columns by header text. */
export function importRows(sheet: unknown[][], slots: number): ImportResult {
  const headerRow = sheet.findIndex((r) => r.some((c) => cellText(c)));
  if (headerRow < 0) return { ok: false, error: 'The file is empty. Use the template to fill in teams.' };
  const headers = (sheet[headerRow] ?? []).map(cellText);

  const targets = new Map<number, ColumnTarget>();
  const warnings: string[] = [];
  const claimed = new Set<string>();
  headers.forEach((h, index) => {
    if (!h) return;
    const target = matchHeader(h);
    if (!target) { warnings.push(`Column “${h}” was ignored.`); return; }
    const id = target.kind === 'team' ? 'team' : `${target.member}.${target.field}`;
    if (claimed.has(id)) { warnings.push(`Column “${h}” repeats an earlier column and was ignored.`); return; }
    claimed.add(id);
    targets.set(index, target);
  });

  if (!claimed.has('team')) return { ok: false, error: 'Missing a “Team” column. Download the template to see the expected headers.' };
  if (!Array.from(claimed).some((id) => id.endsWith('.0'))) return { ok: false, error: 'Missing a “Member 1 Register no” column. Download the template to see the expected headers.' };

  const data = sheet.slice(headerRow + 1).filter((r) => r.some((c) => cellText(c)));
  if (data.length === 0) return { ok: false, error: 'No team rows found under the headers.' };
  if (data.length > MAX_IMPORT_ROWS) return { ok: false, error: `The file has ${data.length} rows. Import at most ${MAX_IMPORT_ROWS} teams at a time.` };

  const rows: GridRow[] = [];
  let overflow = 0;
  for (const source of data) {
    const row = blankRow(slots);
    targets.forEach((target, index) => {
      const text = cellText(source[index]);
      if (!text) return;
      if (target.kind === 'team') row.cells[0] = text;
      else if (target.member > slots) overflow++;
      else row.cells[columnOf(target.member - 1, target.field)] = text;
    });
    rows.push(row);
  }
  if (overflow > 0) {
    return { ok: false, error: `The file has members beyond ${slots} per team. Raise “Members per row” to at least the highest member number, then import again.` };
  }
  return { ok: true, rows, warnings };
}

/** Minimal CSV reader: quoted fields, doubled quotes, commas or semicolons or tabs, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = [',', ';', '\t'].map((d) => ({ d, n: firstLine.split(d).length })).sort((a, b) => b.n - a.n)[0]!.d;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Reads an .xlsx or .csv file in the browser. Nothing is uploaded. */
export async function readTeamFile(file: File, slots: number): Promise<ImportResult> {
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, error: 'The file is larger than 5 MB.' };
  const lower = file.name.toLowerCase();
  try {
    if (lower.endsWith('.csv')) return importRows(parseCsv(await file.text()), slots);
    if (!lower.endsWith('.xlsx')) return { ok: false, error: 'Upload an .xlsx or .csv file.' };
    const { readSheet } = await import('read-excel-file/browser');
    return importRows((await readSheet(file)) as unknown[][], slots);
  } catch {
    return { ok: false, error: 'Could not read that file. Check it is a valid .xlsx or .csv file.' };
  }
}

// ---------- Template ----------

export function templateRows(slots: number): string[][] {
  const example = ['Team Alpha'];
  for (let m = 1; m <= slots; m++) example.push(`21BCA${100 + m}`, `Student ${m} name`, `student${m}@example.edu`);
  return [columnLabels(slots), example];
}

export async function downloadTemplate(slots: number) {
  const writeXlsxFile = (await import('write-excel-file/browser')).default;
  const [header = [], ...rest] = templateRows(slots);
  const sheet = [header.map((value) => ({ value, fontWeight: 'bold' as const })), ...rest.map((r) => r.map((value) => ({ value })))];
  await writeXlsxFile(sheet, { columns: header.map((_, i) => ({ width: i === 0 ? 20 : 24 })) }).toFile('bulk-teams-template.xlsx');
}
