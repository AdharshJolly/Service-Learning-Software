"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { ArrowLeft, Save } from 'lucide-react';
import { ReportPanel } from '@/components/reports/report-panel';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';

export default function AdminEditTeamPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [cycles, setCycles] = useState<any[]>([]);
  const [faculty, setFaculty] = useState<any[]>([]);

  const [teamName, setTeamName] = useState('');
  const [cycleId, setCycleId] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [students, setStudents] = useState<{name: string, regNo: string}[]>(Array(6).fill({name: '', regNo: ''}));

  const load = useCallback(async () => {
    setError('');
    try {
      const [tData, cData, fData] = await Promise.all([
        api.getTeam(params.id),
        api.getCycles(),
        api.getFaculty(),
      ]);

      setCycles(cData.cycles);
      setFaculty(fData.faculty);

      setTeamName(tData.team.name);
      setCycleId(tData.team.cycleId);
      
      if (tData.faculty && tData.faculty.length > 0) {
        setFacultyId(tData.faculty[0].id);
      }
      
      const newStudents = Array(6).fill({name: '', regNo: ''});
      if (tData.members && tData.members.length > 0) {
        tData.members.forEach((m: any, i: number) => {
          if (i < 6) newStudents[i] = { name: m.name, regNo: m.rollNumber };
        });
      }
      setStudents(newStudents);
      
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to fetch data');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      const rolls = students.map(s => s.regNo.trim()).filter(r => r.length > 0);
      
      await api.updateTeam(params.id, {
        name: teamName,
        cycleId,
        facultyId: facultyId || null,
        studentRollNumbers: rolls,
      });

      router.push('/admin/dashboard');
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Could not save the team');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState message="Loading team details..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-6 pb-20">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/dashboard')} className="-ml-3">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader 
        title={`Edit Team: ${teamName}`}
        description="Modify the team details, change faculty assignments, or update the student roster."
      />

      <ReportPanel testId="team-report-panel" title="Team report" description="Generate an immutable PDF and presentation of this team's project, weekly progress, reviews, field visits and evidence." scope={{ reportType: 'TEAM', teamId: params.id }} />

      <form onSubmit={handleSave}>
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          <section aria-labelledby="team-details-heading" className="space-y-4">
            <SectionHeader id="team-details-heading" title="Team Details" description="Core team information" />
            <Card>
              <CardContent className="space-y-5 p-6">
                <Field label="Team Name">
                  <Input value={teamName} onChange={e => setTeamName(e.target.value)} required />
                </Field>
                <Field label="Service Learning Cycle">
                  <Select value={cycleId} onChange={e => setCycleId(e.target.value)} required>
                    <option value="">Select a cycle...</option>
                    {cycles.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Faculty Advisor">
                  <Select value={facultyId} onChange={e => setFacultyId(e.target.value)}>
                    <option value="">None</option>
                    {faculty.map(f => (
                      <option key={f.id} value={f.id}>{f.name} ({f.department})</option>
                    ))}
                  </Select>
                </Field>
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="roster-heading" className="space-y-4">
            <SectionHeader id="roster-heading" title="Student Roster" description="Manage enrolled students by roll number" />
            <Card>
              <CardContent className="flex h-full flex-col p-6">
                <div className="flex flex-grow flex-col space-y-2">
                  <p className="text-sm font-medium text-foreground">Enrolled Students</p>
                  <p className="mb-4 text-caption text-foreground-muted">
                    Members are identified by registration number; names come from the student account. A Reg No already used by another team will block saving.
                  </p>
                  
                  <div className="flex-grow space-y-3">
                    <div className="mb-1 grid grid-cols-2 gap-3 px-1" aria-hidden="true">
                      <span className="text-caption font-medium uppercase text-foreground-muted">Student Name</span>
                      <span className="text-caption font-medium uppercase text-foreground-muted">Registration No</span>
                    </div>
                    {students.map((student, i) => (
                      <div key={i} className="grid grid-cols-2 gap-3">
                        <Input 
                          placeholder="Name (from registration no.)"
                          value={student.name}
                          readOnly
                          aria-label={`Student ${i+1} name`}
                          className="bg-surface-sunken"
                        />
                        <Input 
                          placeholder={`Student ${i+1} Reg No`}
                          value={student.regNo}
                          onChange={e => {
                            const newStudents = [...students];
                            newStudents[i] = { ...newStudents[i], regNo: e.target.value };
                            setStudents(newStudents);
                          }}
                          className="font-mono"
                        />
                      </div>
                    ))}
                  </div>
                </div>
                {saveError && <InlineAlert tone="danger" className="mt-4">{saveError}</InlineAlert>}
                <Button type="submit" loading={saving} className="mt-6 w-full">
                  <Save className="h-4 w-4" aria-hidden="true" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </Button>
              </CardContent>
            </Card>
          </section>
        </div>
      </form>
    </div>
  );
}
