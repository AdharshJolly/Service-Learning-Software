"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ArrowLeft, Save } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';

export default function AdminEditTeamPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  
  const [cycles, setCycles] = useState<any[]>([]);
  const [faculty, setFaculty] = useState<any[]>([]);

  const [teamName, setTeamName] = useState('');
  const [cycleId, setCycleId] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [students, setStudents] = useState<{name: string, regNo: string}[]>(Array(6).fill({name: '', regNo: ''}));

  const load = async () => {
    try {
      const [teamRes, cyclesRes, facultyRes] = await Promise.all([
        apiClient.api.teams[':id'].$get({ param: { id: params.id } }),
        apiClient.api.cycles.$get(),
        apiClient.api.faculty.$get(),
      ]);

      if (!teamRes.ok || !cyclesRes.ok || !facultyRes.ok) {
        throw new Error('Failed to fetch data');
      }

      const tData = (await teamRes.json()) as any;
      const cData = (await cyclesRes.json()) as any;
      const fData = (await facultyRes.json()) as any;

      if (tData.error) throw new Error(tData.error);

      setCycles(cData.cycles || []);
      setFaculty(fData.faculty || []);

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
      
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [params.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const rolls = students.map(s => s.regNo.trim()).filter(r => r.length > 0);
      
      const res = await apiClient.api.teams[':id'].$patch({
        param: { id: params.id },
        json: {
          name: teamName,
          cycleId,
          facultyId: facultyId || null,
          studentRollNumbers: rolls,
        }
      });
      
      const data = await res.json() as any;
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update team');
      }
      
      router.push('/admin/dashboard');
    } catch (err: any) {
      alert("Error: " + err.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState message="Loading team details..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-20">
      <div className="mb-2">
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/dashboard')} className="-ml-3 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader 
        title={`Edit Team: ${teamName}`}
        description="Modify the team details, change faculty assignments, or update the student roster."
      />

      <form onSubmit={handleSave}>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="space-y-6">
            <SectionHeader title="Team Details" description="Core team information" />
            <Card className="border-border shadow-sm">
              <CardContent className="p-6 space-y-5">
                <div className="space-y-2">
                  <Label>Team Name</Label>
                  <Input 
                    value={teamName} 
                    onChange={e => setTeamName(e.target.value)} 
                    required 
                    className="bg-background"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Service Learning Cycle</Label>
                  <select 
                    value={cycleId}
                    onChange={e => setCycleId(e.target.value)}
                    required 
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">Select a cycle...</option>
                    {cycles.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label>Faculty Advisor</Label>
                  <select 
                    value={facultyId}
                    onChange={e => setFacultyId(e.target.value)}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">None</option>
                    {faculty.map(f => (
                      <option key={f.id} value={f.id}>{f.name} ({f.department})</option>
                    ))}
                  </select>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            <SectionHeader title="Student Roster" description="Manage enrolled students by roll number" />
            <Card className="border-border shadow-sm h-[calc(100%-3rem)]">
              <CardContent className="p-6 h-full flex flex-col">
                <div className="space-y-2 flex-grow flex flex-col">
                  <Label>Enrolled Students</Label>
                  <p className="text-xs text-muted-foreground mb-4">
                    Enter the names and registration numbers of the students. Any duplicate Reg No matching another team will block saving.
                  </p>
                  
                  <div className="space-y-3 flex-grow">
                    <div className="grid grid-cols-2 gap-3 mb-1 px-1">
                      <Label className="text-xs text-muted-foreground uppercase">Student Name</Label>
                      <Label className="text-xs text-muted-foreground uppercase">Registration No</Label>
                    </div>
                    {students.map((student, i) => (
                      <div key={i} className="grid grid-cols-2 gap-3">
                        <Input 
                          placeholder={`Student ${i+1} Name`}
                          value={student.name}
                          onChange={e => {
                            const newStudents = [...students];
                            newStudents[i] = { ...newStudents[i], name: e.target.value };
                            setStudents(newStudents);
                          }}
                          className="bg-background"
                        />
                        <Input 
                          placeholder={`Student ${i+1} Reg No`}
                          value={student.regNo}
                          onChange={e => {
                            const newStudents = [...students];
                            newStudents[i] = { ...newStudents[i], regNo: e.target.value };
                            setStudents(newStudents);
                          }}
                          className="bg-background font-mono"
                        />
                      </div>
                    ))}
                  </div>
                </div>
                <Button type="submit" disabled={saving} className="w-full mt-6">
                  <Save className="w-4 h-4 mr-2" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </form>
    </div>
  );
}
