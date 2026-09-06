"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Users, BookOpen, Layers, Briefcase, Plus, AlertCircle } from 'lucide-react';

export default function AdminDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ cycles: any[], teams: any[], students: any[], faculty: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const [creatingCycle, setCreatingCycle] = useState(false);
  const [creatingTeam, setCreatingTeam] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [cyclesRes, teamsRes, studentsRes, facultyRes] = await Promise.all([
        apiClient.api.cycles.$get(),
        apiClient.api.teams.$get(),
        apiClient.api.students.$get(),
        apiClient.api.faculty.$get(),
      ]);
      
      if (!cyclesRes.ok) throw new Error('Unauthorized');

      setData({
        cycles: (await cyclesRes.json() as any).cycles || [],
        teams: (await teamsRes.json() as any).teams || [],
        students: (await studentsRes.json() as any).students || [],
        faculty: (await facultyRes.json() as any).faculty || [],
      });
    } catch (e: any) {
      if (e.message === 'Unauthorized') {
        router.push('/login');
      } else {
        setError('Failed to load dashboard data. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function handleCreateCycle(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreatingCycle(true);
    try {
      const fd = new FormData(e.currentTarget);
      await apiClient.api.cycles.$post({
        json: {
          name: fd.get('name') as string,
          academicYear: fd.get('academicYear') as string,
          department: fd.get('department') as string,
          startDate: new Date(fd.get('startDate') as string).toISOString(),
          endDate: new Date(fd.get('endDate') as string).toISOString(),
        }
      });
      (e.target as HTMLFormElement).reset();
      await load();
    } catch (err: any) {
      alert('Failed to create cycle: ' + err.message);
    } finally {
      setCreatingCycle(false);
    }
  }

  async function handleCreateTeam(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreatingTeam(true);
    try {
      const fd = new FormData(e.currentTarget);
      await apiClient.api.teams.$post({
        json: {
          name: fd.get('name') as string,
          cycleId: fd.get('cycleId') as string,
        }
      });
      (e.target as HTMLFormElement).reset();
      await load();
    } catch (err: any) {
      alert('Failed to create team: ' + err.message);
    } finally {
      setCreatingTeam(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <div className="animate-pulse flex flex-col items-center space-y-4">
          <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
          <p className="text-muted-foreground font-medium">Loading Dashboard...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <Card className="max-w-2xl mx-auto mt-8 border-destructive/20 bg-destructive/5">
        <CardContent className="pt-6 text-center text-destructive">
          <AlertCircle className="w-8 h-8 mx-auto mb-2 text-destructive" />
          <p className="font-semibold text-lg">Error</p>
          <p className="mt-2">{error}</p>
          <Button variant="outline" className="mt-4" onClick={load}>Retry</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      <div>
        <h2 className="text-3xl font-bold tracking-tight">Coordinator Dashboard</h2>
        <p className="text-muted-foreground mt-2">Manage cycles, teams, and institutional service learning data.</p>
      </div>
      
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-6 flex items-center space-x-4">
            <div className="p-3 bg-primary/10 text-primary rounded-lg">
              <Layers className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Active Cycles</p>
              <h3 className="text-2xl font-bold">{data?.cycles.length}</h3>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="p-6 flex items-center space-x-4">
            <div className="p-3 bg-success-muted text-success-muted-foreground rounded-lg">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Total Teams</p>
              <h3 className="text-2xl font-bold">{data?.teams.length}</h3>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="p-6 flex items-center space-x-4">
            <div className="p-3 bg-info-muted text-info-muted-foreground rounded-lg">
              <BookOpen className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Students Enrolled</p>
              <h3 className="text-2xl font-bold">{data?.students.length}</h3>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="p-6 flex items-center space-x-4">
            <div className="p-3 bg-warning-muted text-warning-muted-foreground rounded-lg">
              <Briefcase className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">Faculty Members</p>
              <h3 className="text-2xl font-bold">{data?.faculty.length}</h3>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Management Actions</CardTitle>
            <CardDescription>Create new entities for the service learning platform</CardDescription>
          </CardHeader>
          <CardContent className="space-y-8 flex-grow">
            
            <div className="bg-secondary/30 p-5 rounded-lg border border-border">
              <h4 className="font-semibold mb-4 flex items-center">
                <Plus className="w-4 h-4 mr-2 text-primary" />
                Create New Cycle
              </h4>
              <form onSubmit={handleCreateCycle} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label>Cycle Name</Label>
                    <Input name="name" placeholder="e.g. Fall 2026" required />
                  </div>
                  <div className="space-y-1">
                    <Label>Academic Year</Label>
                    <Input name="academicYear" placeholder="e.g. 2026-2027" required />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Department</Label>
                  <Input name="department" placeholder="Department of Computer Science" required />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label>Start Date</Label>
                    <Input type="date" name="startDate" required />
                  </div>
                  <div className="space-y-1">
                    <Label>End Date</Label>
                    <Input type="date" name="endDate" required />
                  </div>
                </div>
                <Button type="submit" disabled={creatingCycle} className="w-full">
                  {creatingCycle ? 'Creating...' : 'Create Cycle'}
                </Button>
              </form>
            </div>

            <div className="bg-secondary/30 p-5 rounded-lg border border-border">
              <h4 className="font-semibold mb-4 flex items-center">
                <Plus className="w-4 h-4 mr-2 text-primary" />
                Create New Team
              </h4>
              <form onSubmit={handleCreateTeam} className="space-y-4">
                <div className="space-y-1">
                  <Label>Team Name</Label>
                  <Input name="name" placeholder="e.g. Code for Good - Group A" required />
                </div>
                <div className="space-y-1">
                  <Label>Assign to Cycle</Label>
                  <select name="cycleId" required className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
                    <option value="">Select a cycle...</option>
                    {data?.cycles.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <Button type="submit" disabled={creatingTeam} variant="secondary" className="w-full">
                  {creatingTeam ? 'Creating...' : 'Create Team'}
                </Button>
              </form>
            </div>

          </CardContent>
        </Card>
        
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Recent Teams</CardTitle>
            <CardDescription>Recently created service learning teams across all cycles</CardDescription>
          </CardHeader>
          <CardContent className="flex-grow">
            {data?.teams.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <Users className="w-12 h-12 mx-auto opacity-20 mb-3" />
                <p>No teams have been created yet.</p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {data?.teams.map(t => {
                  const cycle = data.cycles.find(c => c.id === t.serviceLearningCycleId);
                  return (
                    <li key={t.id} className="py-3 flex justify-between items-center">
                      <div>
                        <p className="font-medium">{t.name}</p>
                        <p className="text-xs text-muted-foreground">{cycle?.name || 'Unknown Cycle'}</p>
                      </div>
                      <Badge variant="secondary">Active</Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
