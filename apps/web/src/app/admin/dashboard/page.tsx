"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Users, BookOpen, Layers, Briefcase, Plus, ShieldCheck } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { StatCard } from '@/components/ui/stat-card';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';

export default function AdminDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ cycles: any[], teams: any[], students: any[], faculty: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const [creatingCycle, setCreatingCycle] = useState(false);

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

  if (loading && !data) return <LoadingState message="Loading administrator dashboard..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <PageHeader 
        title="Coordinator Dashboard" 
        description="Manage service learning cycles, teams, and institutional data."
      >
        <div className="flex items-center text-sm font-medium text-primary bg-primary/10 px-3 py-1.5 rounded-full">
          <ShieldCheck className="w-4 h-4 mr-2" />
          Admin Access
        </div>
      </PageHeader>
      
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatCard title="Active Cycles" value={data?.cycles.length.toString() || '0'} icon={Layers} />
        <StatCard title="Total Teams" value={data?.teams.length.toString() || '0'} icon={Users} />
        <StatCard title="Students Enrolled" value={data?.students.length.toString() || '0'} icon={BookOpen} />
        <StatCard title="Faculty Members" value={data?.faculty.length.toString() || '0'} icon={Briefcase} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="space-y-6">
          <SectionHeader title="Management Actions" description="Create new entities for the service learning platform" />
          
          <Card className="border-border shadow-sm">
            <CardContent className="p-6 space-y-8">
              
              <div>
                <h4 className="text-lg font-semibold mb-4 flex items-center text-foreground">
                  <Plus className="w-5 h-5 mr-2 text-primary" />
                  Create New Cycle
                </h4>
                <form onSubmit={handleCreateCycle} className="space-y-5 bg-secondary/20 p-5 rounded-lg border border-border/60">
                  <div className="grid grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <Label className="text-foreground/80">Cycle Name</Label>
                      <Input name="name" placeholder="e.g. Fall 2026" required className="bg-background" />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-foreground/80">Academic Year</Label>
                      <Input name="academicYear" placeholder="e.g. 2026-2027" required className="bg-background" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-foreground/80">Department</Label>
                    <Input name="department" placeholder="Department of Computer Science" required className="bg-background" />
                  </div>
                  <div className="grid grid-cols-2 gap-5">
                    <div className="space-y-2">
                      <Label className="text-foreground/80">Start Date</Label>
                      <Input type="date" name="startDate" required className="bg-background text-foreground" />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-foreground/80">End Date</Label>
                      <Input type="date" name="endDate" required className="bg-background text-foreground" />
                    </div>
                  </div>
                  <Button type="submit" disabled={creatingCycle} className="w-full">
                    {creatingCycle ? 'Creating...' : 'Create Cycle'}
                  </Button>
                </form>
              </div>

              <div>
                <h4 className="text-lg font-semibold mb-4 flex items-center text-foreground">
                  <Users className="w-5 h-5 mr-2 text-primary" />
                  Team Roster Management
                </h4>
                <div className="bg-secondary/20 p-5 rounded-lg border border-border/60 text-center space-y-4">
                  <p className="text-sm text-muted-foreground text-left">
                    Use the bulk assignment tool to create teams and assign students and faculty advisors from an Excel spreadsheet.
                  </p>
                  <Button onClick={() => router.push('/admin/teams/create')} className="w-full">
                    Open Mass Assignment Tool
                  </Button>
                </div>
              </div>

            </CardContent>
          </Card>
        </div>
        
        <div className="space-y-6">
          <SectionHeader title="Recent Teams" description="Recently created service learning teams across all cycles" />
          
          <Card className="border-border shadow-sm h-[calc(100%-3rem)]">
            <CardContent className="p-0">
              {data?.teams.length === 0 ? (
                <EmptyState 
                  icon={Users}
                  title="No Teams Found"
                  description="No teams have been created yet. Create a cycle and add teams to get started."
                  className="border-none h-full min-h-[400px]"
                />
              ) : (
                <div className="divide-y divide-border/60">
                  {data?.teams.map(t => {
                    const cycle = data.cycles.find(c => c.id === t.cycleId);
                    return (
                      <div 
                        key={t.id} 
                        onClick={() => router.push(`/admin/teams/${t.id}`)}
                        className="p-5 hover:bg-muted/30 transition-colors flex justify-between items-center cursor-pointer"
                      >
                        <div>
                          <p className="font-semibold text-foreground text-sm tracking-tight hover:underline">{t.name}</p>
                          <p className="text-xs text-muted-foreground mt-1">{cycle?.name || 'Unknown Cycle'}</p>
                        </div>
                        <StatusBadge status="ACTIVE" showIcon={false} />
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
