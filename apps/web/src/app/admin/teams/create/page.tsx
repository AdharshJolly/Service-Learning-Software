"use client";

import { useState, useEffect, ClipboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';

const NUM_STUDENTS = 6;
const COLS = ['Team Name'];
for (let i = 1; i <= NUM_STUDENTS; i++) {
  COLS.push(`Student ${i} Name`);
  COLS.push(`Student ${i} RegNo`);
}

export default function BulkCreateTeamsPage() {
  const router = useRouter();
  const [grid, setGrid] = useState<string[][]>(Array(10).fill([]).map(() => Array(COLS.length).fill('')));
  const [cycles, setCycles] = useState<any[]>([]);
  const [faculty, setFaculty] = useState<any[]>([]);
  
  const [showModal, setShowModal] = useState(false);
  const [selectedCycleId, setSelectedCycleId] = useState('');
  const [selectedFacultyId, setSelectedFacultyId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const [cData, fData] = await Promise.all([api.getCycles(), api.getFaculty()]);
        setCycles(cData.cycles);
        setFaculty(fData.faculty);
      } catch (err: unknown) {
        // Submission stays blocked until a cycle/faculty is chosen, so say why the selectors are empty.
        setFormError(err instanceof Error ? `Could not load cycles and faculty: ${err.message}` : 'Could not load cycles and faculty.');
      }
    }
    load();
  }, []);

  const handleCellChange = (rowIndex: number, colIndex: number, val: string) => {
    const newGrid = [...grid];
    newGrid[rowIndex] = [...newGrid[rowIndex]];
    newGrid[rowIndex][colIndex] = val;
    setGrid(newGrid);
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>, startRow: number, startCol: number) => {
    e.preventDefault();
    const pasteData = e.clipboardData.getData('text/plain');
    if (!pasteData) return;

    const rows = pasteData.split(/\r?\n/);
    const newGrid = [...grid];

    rows.forEach((rowStr, i) => {
      const r = startRow + i;
      if (r >= newGrid.length) {
        newGrid.push(Array(COLS.length).fill('')); // add rows if needed
      }
      const cells = rowStr.split('\t');
      newGrid[r] = [...newGrid[r]];
      cells.forEach((cellVal, j) => {
        const c = startCol + j;
        if (c < COLS.length) {
          newGrid[r][c] = cellVal.trim();
        }
      });
    });

    setGrid(newGrid);
  };

  const addMoreRows = () => {
    setGrid([...grid, ...Array(5).fill([]).map(() => Array(COLS.length).fill(''))]);
  };

  const handleSubmit = async () => {
    if (!selectedCycleId || !selectedFacultyId) {
      setFormError('Please select both a Cycle and a Faculty member.');
      return;
    }
    setSubmitting(true);
    setFormError(null);

    // Filter out rows without a team name
    const validRows = grid.filter(row => row[0].trim() !== '');
    const created: string[][] = [];

    try {
      for (const row of validRows) {
        const teamName = row[0].trim();
        const studentRollNumbers: string[] = [];
        
        // Extract roll numbers (columns 2, 4, 6, 8, 10, 12 based on 0-index)
        for (let i = 1; i <= NUM_STUDENTS; i++) {
          const regNoCol = i * 2;
          const regNo = row[regNoCol]?.trim();
          if (regNo) {
            studentRollNumbers.push(regNo);
          }
        }

        await api.createTeam({
          name: teamName,
          cycleId: selectedCycleId,
          facultyId: selectedFacultyId,
          studentRollNumbers: studentRollNumbers.length > 0 ? studentRollNumbers : undefined,
        });
        created.push(row);
      }
      router.push('/admin/dashboard');
    } catch (err: unknown) {
      const failed = validRows[created.length]?.[0].trim();
      const reason = err instanceof Error ? err.message : 'Request failed';
      // Teams are created one by one. Drop the rows that already exist so a retry cannot create them twice.
      if (created.length > 0) setGrid(grid.filter(row => !created.includes(row)));
      setFormError(
        `${created.length} of ${validRows.length} teams were created. Could not create "${failed}": ${reason}` +
        (created.length > 0 ? ' The created teams were removed from the grid; fix the problem and submit again.' : ''),
      );
      setSubmitting(false);
    }
  };

  const teamCount = grid.filter(r => r[0].trim() !== '').length;

  return (
    <div className="space-y-6 pb-20">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/dashboard')} className="-ml-3">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader
        title="Mass Create Teams"
        description="Copy and paste team and student data from Excel. Each row represents a new team."
      />

      <Card className="overflow-hidden">
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-max border-collapse text-left text-sm">
            <caption className="sr-only">Teams to create, one row per team</caption>
            <thead className="border-b border-border bg-surface-sunken text-caption uppercase text-foreground-muted">
              <tr>
                <th scope="col" className="w-8 border-r border-border px-1 py-3 text-center">#</th>
                {COLS.map((c, i) => (
                  <th key={i} scope="col" className="border-r border-border px-4 py-3 font-semibold tracking-wider">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-border hover:bg-hover">
                  <td className="border-r border-border px-1 py-2 text-center text-foreground-muted">{rowIndex + 1}</td>
                  {row.map((cell, colIndex) => (
                    <td key={colIndex} className="border-r border-border p-0">
                      <input
                        type="text"
                        aria-label={`Row ${rowIndex + 1} ${COLS[colIndex]}`}
                        className="h-full min-h-[44px] lg:min-h-[40px] w-full bg-transparent px-3 py-2 transition-colors duration-fast focus:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        value={cell}
                        onChange={(e) => handleCellChange(rowIndex, colIndex, e.target.value)}
                        onPaste={(e) => handlePaste(e, rowIndex, colIndex)}
                        placeholder={rowIndex === 0 && colIndex === 0 ? "Paste from Excel here..." : ""}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-border bg-surface-sunken p-4">
          <Button variant="outline" size="sm" onClick={addMoreRows}>
            + Add more rows
          </Button>
          <Button onClick={() => setShowModal(true)}>
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            Review & Submit
          </Button>
        </div>
      </Card>

      <Dialog open={showModal} onOpenChange={(o) => { if (!submitting) setShowModal(o); }}>
        <DialogContent
          title="Assign Faculty & Cycle"
          description={`Select the faculty member who will guide these ${teamCount} teams.`}
        >
          <div className="space-y-5">
            <Field label="Service Learning Cycle">
              <Select value={selectedCycleId} onChange={e => setSelectedCycleId(e.target.value)}>
                <option value="">Select a cycle...</option>
                {cycles.map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </Field>

            <Field label="Faculty Advisor">
              <Select value={selectedFacultyId} onChange={e => setSelectedFacultyId(e.target.value)}>
                <option value="">Select a faculty member...</option>
                {faculty.map(f => (
                  <option key={f.id} value={f.id}>{f.name} ({f.department})</option>
                ))}
              </Select>
            </Field>

            {formError && <InlineAlert tone="danger">{formError}</InlineAlert>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowModal(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} loading={submitting}>
              {submitting ? 'Assigning...' : 'Assign Teams'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
