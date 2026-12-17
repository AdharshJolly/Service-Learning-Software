import { beforeEach, describe, expect, it, vi } from 'vitest';

const { readSheet, writeFile, writeXlsx } = vi.hoisted(() => {
  const writeFile = vi.fn().mockResolvedValue(undefined);
  return { readSheet: vi.fn(), writeFile, writeXlsx: vi.fn(() => ({ toFile: writeFile })) };
});
vi.mock('read-excel-file/browser', () => ({ readSheet }));
vi.mock('write-excel-file/browser', () => ({ default: writeXlsx }));

import {
  applyPaste, blankGrid, buildTeams, cellCount, cellText, checkGrid, clampSlots, collectIssues, columnLabels, countStudents,
  downloadTemplate, hasData, importRows, incompleteRows, parseClipboard, parseCsv, pasteSlotsNeeded, readTeamFile, resizeGrid, slotsHoldData, templateRows,
  DEFAULT_SLOTS, MAX_IMPORT_ROWS, MAX_SLOTS, type GridRow,
} from '@/lib/bulk-team-grid';
import type { BulkResult } from '@/lib/api/types';

/** A row from a team name and members as [register, name, email]. */
function row(slots: number, team: string, ...members: [string, string?, string?][]): GridRow {
  const [r] = blankGrid(1, slots);
  r!.cells[0] = team;
  members.forEach(([reg, name = '', email = ''], m) => {
    r!.cells[1 + m * 3] = reg;
    r!.cells[2 + m * 3] = name;
    r!.cells[3 + m * 3] = email;
  });
  return r!;
}

describe('slots and labels', () => {
  it('clamps the member count', () => {
    expect(clampSlots(0)).toBe(1);
    expect(clampSlots(3.9)).toBe(3);
    expect(clampSlots(500)).toBe(MAX_SLOTS);
    expect(clampSlots(Number.NaN)).toBe(DEFAULT_SLOTS);
  });

  it('labels one team column and three columns per member', () => {
    expect(columnLabels(2)).toEqual([
      'Team', 'Member 1 Register no', 'Member 1 Name', 'Member 1 Email', 'Member 2 Register no', 'Member 2 Name', 'Member 2 Email',
    ]);
    expect(cellCount(2)).toBe(7);
  });

  it('resizes rows and reports data in removed slots', () => {
    const grid = [row(3, 'A', ['1'], ['2'], ['3'])];
    expect(slotsHoldData(grid, 2)).toBe(true);
    expect(slotsHoldData(grid, 3)).toBe(false);
    const smaller = resizeGrid(grid, 2);
    expect(smaller[0]!.cells).toHaveLength(7);
    expect(smaller[0]!.id).toBe(grid[0]!.id);
    const bigger = resizeGrid(smaller, 4);
    expect(bigger[0]!.cells).toHaveLength(13);
    expect(bigger[0]!.cells[7]).toBe('');
    expect(hasData(bigger[0]!)).toBe(true);
    expect(hasData(blankGrid(1, 2)[0]!)).toBe(false);
  });
});

describe('buildTeams', () => {
  it('builds one team per row with only members that have a register number', () => {
    const grid = [row(3, ' Alpha ', ['R1', 'Asha', 'a@x.edu'], ['R2', 'Bo', 'b@x.edu']), row(3, 'Beta', ['R3']), row(3, '')];
    expect(buildTeams(grid, 3)).toEqual([
      { name: 'Alpha', students: [{ registerNumber: 'R1', name: 'Asha', email: 'a@x.edu' }, { registerNumber: 'R2', name: 'Bo', email: 'b@x.edu' }] },
      { name: 'Beta', students: [{ registerNumber: 'R3', name: '', email: '' }] },
    ]);
    expect(countStudents(grid, 3)).toBe(3);
  });

  it('skips a gap between members', () => {
    const grid = [row(3, 'Alpha', ['R1'], ['', '', ''], ['R3'])];
    expect(buildTeams(grid, 3)[0]!.students.map((s) => s.registerNumber)).toEqual(['R1', 'R3']);
  });
});

describe('incompleteRows and checkGrid', () => {
  it('flags rows with details but no team, or a member without a register number', () => {
    const grid = [row(2, '', ['R1']), row(2, 'Beta', ['', 'Name only']), row(2, 'Gamma'), row(2, 'Ok', ['R9']), row(2, '')];
    expect(incompleteRows(grid, 2)).toEqual([1, 2, 3]);
  });

  it('accepts a valid grid', () => {
    const grid = [row(2, 'A', ['R1', 'Asha', 'a@x.edu']), row(2, 'B', ['R2'])];
    expect(checkGrid(grid, 2, 2).size).toBe(0);
  });

  it('reports a repeated team name on the later row', () => {
    const grid = [row(2, 'A', ['R1']), row(2, 'a', ['R2'])];
    const issues = checkGrid(grid, 2, 2);
    expect(issues.get(grid[1]!.id)).toMatchObject({ column: 0 });
    expect(issues.get(grid[1]!.id)!.message).toMatch(/row 1/);
    expect(issues.has(grid[0]!.id)).toBe(false);
  });

  it('reports a repeated register number across teams and inside a team', () => {
    const across = [row(2, 'A', ['R1']), row(2, 'B', ['r1'])];
    expect(checkGrid(across, 2, 2).get(across[1]!.id)!.message).toMatch(/already in row 1/);
    const within = [row(2, 'A', ['R1'], ['R1'])];
    expect(checkGrid(within, 2, 2).get(within[0]!.id)).toMatchObject({ column: 4 });
  });

  it('points at the cell with an invalid value', () => {
    const grid = [row(2, 'A', ['R1'], ['R2', 'Bo', `${'e'.repeat(260)}@x.edu`])];
    expect(checkGrid(grid, 2, 2).get(grid[0]!.id)).toMatchObject({ column: 6 });
  });

  it('flags a missing team, missing members, and more members than the maximum', () => {
    const noTeam = [row(2, '', ['R1'])];
    expect(checkGrid(noTeam, 2, 2).get(noTeam[0]!.id)).toMatchObject({ column: 0 });
    const noMembers = [row(2, 'A')];
    expect(checkGrid(noMembers, 2, 2).get(noMembers[0]!.id)).toMatchObject({ column: 1 });
    const tooMany = [row(3, 'A', ['R1'], ['R2'], ['R3'])];
    const issue = checkGrid(tooMany, 3, 2).get(tooMany[0]!.id);
    expect(issue).toMatchObject({ column: 7 });
    expect(issue!.message).toMatch(/at most 2/);
    const noReg = [row(2, 'A', ['R1'], ['', 'Bo'])];
    expect(checkGrid(noReg, 2, 2).get(noReg[0]!.id)).toMatchObject({ column: 4 });
  });

  it('rejects an over-long team name', () => {
    const grid = [row(1, 'x'.repeat(256), ['R1'])];
    expect(checkGrid(grid, 1, 2).get(grid[0]!.id)!.message).toMatch(/255/);
  });

  it('ignores blank rows', () => {
    expect(checkGrid(blankGrid(3, 2), 2, 2).size).toBe(0);
  });
});

describe('paste', () => {
  it('splits tab and newline text and drops a team header line', () => {
    expect(parseClipboard('Team\tMember 1 Register no\nA\tR1\tAsha\r\nB\tR2\r\n')).toEqual([['A', 'R1', 'Asha'], ['B', 'R2']]);
    expect(parseClipboard('Team name\nA')).toEqual([['A']]);
    expect(parseClipboard('Team')).toEqual([['Team']]);
  });

  it('keeps a data row whose team is literally "Team" and a header pasted into a member column', () => {
    expect(parseClipboard('Team\tR1\tAsha\nB\tR2')).toEqual([['Team', 'R1', 'Asha'], ['B', 'R2']]);
    expect(parseClipboard('Team\nB', 2)).toEqual([['Team'], ['B']]);
  });

  it('reports the member slots a paste needs when it overflows the grid', () => {
    expect(pasteSlotsNeeded(1, 0, [['A', 'R1', 'Asha', 'a@x.edu']])).toBe(0);
    expect(pasteSlotsNeeded(1, 0, [['A', 'R1', 'Asha', 'a@x.edu', 'R2']])).toBe(2);
    expect(pasteSlotsNeeded(1, 3, [['a@x.edu', 'R2', '', '']])).toBe(2);
    expect(pasteSlotsNeeded(1, 0, [['A', 'R1', 'Asha', 'a@x.edu', '', '']])).toBe(0);
  });

  it('writes positionally from the chosen cell, adds rows and drops cells beyond the last column', () => {
    const grid = blankGrid(1, 1);
    const next = applyPaste(grid, 1, 0, 0, [['A', 'R1', 'Asha', 'a@x.edu', 'extra'], ['B', 'R2']]);
    expect(next).toHaveLength(2);
    expect(next[0]!.cells).toEqual(['A', 'R1', 'Asha', 'a@x.edu']);
    expect(next[1]!.cells.slice(0, 2)).toEqual(['B', 'R2']);
    const mid = applyPaste(next, 1, 0, 2, [['Zed']]);
    expect(mid[0]!.cells[2]).toBe('Zed');
  });
});

describe('importRows', () => {
  const header = ['Team', 'Member 1 Register no', 'Member 1 Name', 'Member 1 Email', 'Member 2 Register no', 'Member 2 Name', 'Member 2 Email'];

  it('imports by header and treats numeric cells as text', () => {
    const res = importRows([header, ['Alpha', 2101, 'Asha', 'a@x.edu', 2102, 'Bo', 'b@x.edu'], [null, null], ['Beta', 'R3']], 2);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]!.cells).toEqual(['Alpha', '2101', 'Asha', 'a@x.edu', '2102', 'Bo', 'b@x.edu']);
    expect(res.rows[1]!.cells.slice(0, 2)).toEqual(['Beta', 'R3']);
    expect(res.warnings.join(' ')).toMatch(/2 register numbers were stored as numbers.*leading zeros/);
  });

  it('does not warn when register numbers are text', () => {
    const res = importRows([header, ['Alpha', '00123', 'Asha', 'a@x.edu']], 2);
    expect(res.ok && res.warnings).toEqual([]);
  });

  it('matches reordered headers with different spelling and warns about unknown ones', () => {
    const res = importRows([['Notes', 'MEMBER 1 EMAIL', 'member_1_reg_no', 'Team Name', 'Member 1 Name', 'Team Name'], ['hi', 'a@x.edu', 'R1', 'Alpha', 'Asha', 'Dup']], 1);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.rows[0]!.cells).toEqual(['Alpha', 'R1', 'Asha', 'a@x.edu']);
    expect(res.warnings.join(' ')).toMatch(/Notes/);
    expect(res.warnings.join(' ')).toMatch(/repeats/);
  });

  it('skips leading blank rows before the headers', () => {
    const res = importRows([[null], [], header.slice(0, 2), ['A', 'R1']], 2);
    expect(res.ok).toBe(true);
  });

  it('blocks a file without the required columns', () => {
    expect(importRows([], 2)).toMatchObject({ ok: false, error: expect.stringMatching(/empty/) });
    expect(importRows([['Name', 'Email'], ['a', 'b']], 2)).toMatchObject({ ok: false, error: expect.stringMatching(/“Team”/) });
    expect(importRows([['Team', 'Member 1 Name'], ['a', 'b']], 2)).toMatchObject({ ok: false, error: expect.stringMatching(/Register no/) });
    expect(importRows([header], 2)).toMatchObject({ ok: false, error: expect.stringMatching(/No team rows/) });
  });

  it('blocks too many rows and members beyond the slots', () => {
    const many = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => [`T${i}`, `R${i}`]);
    expect(importRows([['Team', 'Member 1 Register no'], ...many], 2)).toMatchObject({ ok: false, error: expect.stringMatching(/at most 100/) });
    expect(importRows([header, ['A', 'R1', '', '', 'R2']], 1)).toMatchObject({ ok: false, error: expect.stringMatching(/beyond 1/) });
  });

  it('ignores empty member columns beyond the slots', () => {
    expect(importRows([header, ['A', 'R1']], 1).ok).toBe(true);
  });

  it('converts cell values to text', () => {
    expect(cellText(null)).toBe('');
    expect(cellText(undefined)).toBe('');
    expect(cellText(12)).toBe('12');
    expect(cellText(Number.NaN)).toBe('');
    expect(cellText(' x ')).toBe('x');
    expect(cellText(true)).toBe('true');
    expect(cellText(new Date('2024-05-06T00:00:00Z'))).toBe('2024-05-06');
    expect(cellText(new Date('nope'))).toBe('');
  });
});

describe('parseCsv', () => {
  it('reads quoted fields, doubled quotes, CRLF and a BOM', () => {
    expect(parseCsv('\uFEFFTeam,Note\r\n"A, B","say ""hi"""\r\nC,D')).toEqual([['Team', 'Note'], ['A, B', 'say "hi"'], ['C', 'D']]);
  });

  it('detects semicolons and tabs', () => {
    expect(parseCsv('"a,b,c";d\n1;2')).toEqual([['a,b,c', 'd'], ['1', '2']]);
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a\tb\n1\t2\n')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('keeps a quoted newline and a lone CR as row breaks', () => {
    expect(parseCsv('a,b\n"x\ny",z\r1,2')).toEqual([['a', 'b'], ['x\ny', 'z'], ['1', '2']]);
  });
});

describe('readTeamFile', () => {
  beforeEach(() => vi.clearAllMocks());
  const file = (name: string, content = 'x', size?: number) => {
    const f = new File([content], name);
    if (size !== undefined) Object.defineProperty(f, 'size', { value: size });
    return f;
  };

  it('rejects oversize and unsupported files', async () => {
    expect(await readTeamFile(file('a.xlsx', 'x', 6 * 1024 * 1024), 2)).toMatchObject({ ok: false, error: expect.stringMatching(/5 MB/) });
    expect(await readTeamFile(file('a.pdf'), 2)).toMatchObject({ ok: false, error: expect.stringMatching(/\.xlsx or \.csv/) });
  });

  it('reads an xlsx through the sheet reader', async () => {
    readSheet.mockResolvedValue([['Team', 'Member 1 Register no'], ['A', 101]]);
    const res = await readTeamFile(file('teams.XLSX'), 1);
    expect(res).toMatchObject({ ok: true });
    if (res.ok) expect(res.rows[0]!.cells).toEqual(['A', '101', '', '']);
  });

  it('reports an unreadable workbook', async () => {
    readSheet.mockRejectedValue(new Error('bad zip'));
    expect(await readTeamFile(file('broken.xlsx'), 1)).toMatchObject({ ok: false, error: expect.stringMatching(/Could not read/) });
  });

  it('reads a csv', async () => {
    const csv = { name: 'teams.csv', size: 40, text: () => Promise.resolve('Team,Member 1 Register no\nA,R1\n') } as unknown as File;
    const res = await readTeamFile(csv, 1);
    expect(res).toMatchObject({ ok: true });
    if (res.ok) expect(res.rows[0]!.cells.slice(0, 2)).toEqual(['A', 'R1']);
  });
});

describe('template', () => {
  it('has the header row and one example row sized to the slots, and it round-trips through the importer', () => {
    const [head, example] = templateRows(3);
    expect(head).toEqual(columnLabels(3));
    expect(example).toHaveLength(10);
    const back = importRows(templateRows(3), 3);
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.warnings).toEqual([]);
      expect(back.rows[0]!.cells).toEqual(example);
    }
  });

  it('writes a bold header and a file name', async () => {
    await downloadTemplate(2);
    const sheet = writeXlsx.mock.calls[0]![0] as { value: string; fontWeight?: string }[][];
    expect(sheet[0]![0]).toEqual({ value: 'Team', fontWeight: 'bold' });
    expect(sheet).toHaveLength(2);
    expect(writeFile).toHaveBeenCalledWith('bulk-teams-template.xlsx');
  });
});

describe('collectIssues', () => {
  const result = (teams: BulkResult['teams']): BulkResult => ({
    dryRun: true,
    summary: { teamsOk: 0, teamsSkipped: teams.length, usersCreated: 0, studentsPlaced: 0, rowErrors: 1, invitesSent: 0, invitesNotSent: 0 },
    teams,
  });

  it('points a row error at the member cell', () => {
    const grid = [row(2, 'A', ['R1', 'Asha', 'a@x.edu'], ['R2'])];
    const issues = collectIssues(grid, 2, result([{ name: 'a', status: 'SKIPPED', teamCreated: false, errors: [], rows: [
      { registerNumber: 'R1', status: 'REUSED' },
      { registerNumber: 'r2', status: 'ERROR', code: 'MISSING_FIELDS', message: 'Name is required.' },
    ] }]));
    expect(issues.get(grid[0]!.id)).toMatchObject({ column: 5, message: 'Name is required.' });
  });

  it('chooses the email, or the register cell, from the code', () => {
    const grid = [row(1, 'A', ['R1', 'Asha', '']), row(1, 'B', ['R2', 'Bo', 'b@x.edu'])];
    const issues = collectIssues(grid, 1, result([
      { name: 'A', status: 'SKIPPED', teamCreated: false, errors: [], rows: [{ registerNumber: 'R1', status: 'ERROR', code: 'MISSING_FIELDS', message: 'x' }] },
      { name: 'B', status: 'SKIPPED', teamCreated: false, errors: [], rows: [{ registerNumber: 'R2', status: 'ERROR', code: 'EMAIL_TAKEN', message: 'taken' }] },
    ]));
    expect(issues.get(grid[0]!.id)!.column).toBe(3);
    expect(issues.get(grid[1]!.id)!.column).toBe(3);
  });

  it('uses the team error on the first column when no member failed, and ignores unknown teams', () => {
    const grid = [row(1, 'A', ['R1'])];
    const issues = collectIssues(grid, 1, result([
      { name: 'A', status: 'SKIPPED', teamCreated: false, errors: [{ code: 'X', message: 'Team is archived.' }], rows: [{ registerNumber: 'R1', status: 'SKIPPED' }] },
      { name: 'Ghost', status: 'SKIPPED', teamCreated: false, errors: [{ code: 'X', message: 'ignored' }], rows: [] },
    ]));
    expect(issues.get(grid[0]!.id)).toMatchObject({ column: 0, message: 'Team is archived.' });
    expect(issues.size).toBe(1);
  });
});
