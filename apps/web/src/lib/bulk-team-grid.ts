import { bulkStudentRowSchema, bulkTeamSchema } from '@service-learning/validation';
import type { BulkResult } from '@/lib/api/types';

/** Each member slot has these three cells, in this order. */
export const MEMBER_FIELDS = ['Register no', 'Name', 'Email'] as const;
const FIELDS_PER_MEMBER = MEMBER_FIELDS.length;
export const MIN_SLOTS = 1;
/** Matches the server limit of 50 students per team. */
export const MAX_SLOTS = 50;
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
  grid.forEach((row, index) => {
    if (!hasData(row)) return;
    const issue = checkRow(row, index + 1, slots, maxTeamSize, seenTeams);
    if (issue) issues.set(row.id, issue);
  });
  repeatedRegisters(grid, slots).forEach((issue, id) => { if (!issues.has(id)) issues.set(id, issue); });
  return issues;
}

function checkRow(row: GridRow, rowNumber: number, slots: number, maxTeamSize: number, seenTeams: Map<string, number>): RowIssue | null {
  const team = (row.cells[0] ?? '').trim();
  const members = membersOf(row, slots);
  if (!team) return { column: 0, message: 'Enter a team name.' };
  if (!bulkTeamSchema.shape.name.safeParse(team).success) return { column: 0, message: 'Use 255 characters or fewer for the team name.' };
  if (members.length === 0) return { column: columnOf(0, 0), message: 'Add at least one member.' };

  const key = team.toLowerCase();
  const earlier = seenTeams.get(key);
  if (earlier !== undefined) return { column: 0, message: `Team name repeats row ${earlier}. Use each team name once.` };
  seenTeams.set(key, rowNumber);

  return checkMembers(members, maxTeamSize);
}

function checkMembers(members: Member[], maxTeamSize: number): RowIssue | null {
  const missing = members.find((m) => !m.registerNumber);
  if (missing) return { column: columnOf(missing.slot, 0), message: `Member ${missing.slot + 1} needs a register number.` };
  if (members.length > maxTeamSize) return { column: columnOf(members[maxTeamSize]!.slot, 0), message: `A team can have at most ${maxTeamSize} members.` };

  const registers = new Set<string>();
  for (const m of members) {
    const reg = m.registerNumber.toLowerCase();
    if (registers.has(reg)) return { column: columnOf(m.slot, 0), message: `Member ${m.slot + 1} repeats a register number in this team.` };
    registers.add(reg);
    const issue = memberIssue(m);
    if (issue) return issue;
  }
  return null;
}

function memberIssue(m: Member): RowIssue | null {
  const parsed = bulkStudentRowSchema.safeParse({ registerNumber: m.registerNumber, name: m.name, email: m.email });
  if (parsed.success) return null;
  const issue = parsed.error.issues[0];
  const field = ['registerNumber', 'name', 'email'].indexOf(String(issue?.path[0]));
  return { column: columnOf(m.slot, Math.max(0, field)), message: issue?.message ?? 'Check this member’s details.' };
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

/** A header line starts with a Team label and every other cell is empty or a known column label. */
function isHeaderLine(line: string): boolean {
  const [first = '', ...rest] = line.split('\t');
  if (!TEAM_NAMES.has(normalize(first))) return false;
  return rest.every((c) => !c.trim() || matchHeader(c) !== null);
}

/** Splits clipboard text (Excel copies tab/newline separated) into rows of cells. A header line is dropped only when pasting from the Team column. */
export function parseClipboard(text: string, startCol = 0): string[][] {
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
  if (startCol === 0 && lines.length > 1 && lines[0] !== undefined && isHeaderLine(lines[0])) lines.shift();
  return lines.map((line) => line.split('\t').map((c) => c.trim()));
}

/** Member slots a paste needs when it has details beyond the grid's last column; 0 when it fits. */
export function pasteSlotsNeeded(slots: number, startCol: number, cells: string[][]): number {
  const width = cellCount(slots);
  let lastCol = -1;
  for (const line of cells) line.forEach((cell, j) => { if (cell && startCol + j > lastCol) lastCol = startCol + j; });
  return lastCol < width ? 0 : Math.ceil(lastCol / FIELDS_PER_MEMBER);
}

/** Writes pasted cells into the grid starting at a cell; extra rows are added. Callers reject pastes that overflow first (see pasteSlotsNeeded). */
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
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  return '';
}

type ColumnTarget = { kind: 'team' } | { kind: 'member'; member: number; field: 0 | 1 | 2 };

function matchHeader(header: string): ColumnTarget | null {
  const key = normalize(header);
  if (TEAM_NAMES.has(key)) return { kind: 'team' };
  const m = /^member(\d+)([a-z]*)$/.exec(key);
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
  let numericRegisters = 0;
  for (const source of data) {
    const row = blankRow(slots);
    targets.forEach((target, index) => {
      const text = cellText(source[index]);
      if (!text) return;
      if (target.kind === 'member' && target.field === 0 && typeof source[index] === 'number') numericRegisters++;
      if (target.kind === 'team') row.cells[0] = text;
      else if (target.member > slots) overflow++;
      else row.cells[columnOf(target.member - 1, target.field)] = text;
    });
    rows.push(row);
  }
  if (overflow > 0) {
    return { ok: false, error: `The file has members beyond ${slots} per team. Raise “Members per row” to at least the highest member number, then import again.` };
  }
  if (numericRegisters > 0) {
    warnings.push(`${numericRegisters} register number${numericRegisters === 1 ? ' was' : 's were'} stored as numbers in the file, so any leading zeros are lost. Check them, or format that column as Text and upload again.`);
  }
  return { ok: true, rows, warnings };
}

/** Minimal CSV reader: quoted fields, doubled quotes, commas or semicolons or tabs, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(clean);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i]!;
    if (ch === '"') {
      const quoted = readQuoted(clean, i + 1);
      field += quoted.text;
      i = quoted.next;
    } else if (ch === delimiter) {
      row.push(field); field = ''; i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field); rows.push(row); row = []; field = '';
      i += ch === '\r' && clean[i + 1] === '\n' ? 2 : 1;
    } else { field += ch; i++; }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Reads a quoted field starting just after its opening quote; a doubled quote is a literal quote. */
function readQuoted(clean: string, start: number): { text: string; next: number } {
  let text = '';
  let i = start;
  while (i < clean.length) {
    if (clean[i] !== '"') text += clean[i++];
    else if (clean[i + 1] === '"') { text += '"'; i += 2; } else return { text, next: i + 1 };
  }
  return { text, next: i };
}

function detectDelimiter(clean: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const ch of clean) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && ch in counts) counts[ch]!++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]![0];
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
