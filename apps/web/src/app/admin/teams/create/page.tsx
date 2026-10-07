"use client";

import { useState, useEffect, ClipboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ArrowLeft, Upload, CheckCircle2, X } from 'lucide-react';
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

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-20">
      <div className="mb-2">
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/dashboard')} className="-ml-3 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader 
        title="Mass Create Teams"
        description="Copy and paste team and student data from Excel. Each row represents a new team."
      />

      <Card className="border-border shadow-sm overflow-hidden">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-sm text-left border-collapse min-w-max">
            <thead className="text-xs uppercase bg-secondary/50 text-muted-foreground border-b border-border/50">
              <tr>
                <th className="px-1 py-3 text-center w-8 border-r border-border/50">#</th>
                {COLS.map((c, i) => (
                  <th key={i} className="px-4 py-3 font-semibold border-r border-border/50 tracking-wider">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-border/20 hover:bg-muted/10">
                  <td className="px-1 py-2 text-center text-muted-foreground border-r border-border/50">{rowIndex + 1}</td>
                  {row.map((cell, colIndex) => (
                    <td key={colIndex} className="p-0 border-r border-border/50">
                      <input
                        type="text"
                        className="w-full h-full min-h-[40px] px-3 py-2 bg-transparent focus:outline-none focus:ring-2 focus:ring-primary/50 focus:bg-background transition-colors"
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
        <div className="p-4 border-t border-border/50 bg-secondary/20 flex items-center justify-between">
          <Button variant="outline" size="sm" onClick={addMoreRows}>
            + Add more rows
          </Button>
          <Button onClick={() => setShowModal(true)}>
            <CheckCircle2 className="w-4 h-4 mr-2" />
            Review & Submit
          </Button>
        </div>
      </Card>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <Card className="w-full max-w-lg shadow-xl border-border">
            <CardHeader className="border-b border-border/50 pb-4 flex flex-row items-center justify-between">
              <div>
                <CardTitle>Assign Faculty & Cycle</CardTitle>
                <CardDescription className="mt-1">
                  Select the faculty member who will guide these {grid.filter(r => r[0].trim() !== '').length} teams.
                </CardDescription>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setShowModal(false)} className="rounded-full">
                <X className="w-4 h-4" />
              </Button>
            </CardHeader>
            <CardContent className="space-y-6 pt-6">
              <div className="space-y-2">
                <Label className="text-foreground/80 font-semibold">Service Learning Cycle</Label>
                <select 
                  value={selectedCycleId}
                  onChange={e => setSelectedCycleId(e.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="">Select a cycle...</option>
                  {cycles.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              
              <div className="space-y-2">
                <Label className="text-foreground/80 font-semibold">Faculty Advisor</Label>
                <select 
                  value={selectedFacultyId}
                  onChange={e => setSelectedFacultyId(e.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="">Select a faculty member...</option>
                  {faculty.map(f => (
                    <option key={f.id} value={f.id}>{f.name} ({f.department})</option>
                  ))}
                </select>
              </div>

              {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}

              <div className="pt-4 flex justify-end space-x-3">
                <Button variant="outline" onClick={() => setShowModal(false)} disabled={submitting}>
                  Cancel
                </Button>
                <Button onClick={handleSubmit} disabled={submitting}>
                  {submitting ? 'Assigning...' : 'Assign Teams'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
