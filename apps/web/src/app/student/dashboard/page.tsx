"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ChevronRight, CalendarDays, Users, FolderKanban, FileEdit, Clock, MapPinned } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { StatCard } from '@/components/ui/stat-card';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType } from '@/components/ui/status-badge';

export default function StudentDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ team: any, project: any, updates: any[], periods: any[], studentProfile?: any } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);
  const [proposeError, setProposeError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const meData = await api.getMe();
      const studentProfile = meData.user.profile;

      const teamsData = await api.getTeams();
      const team = teamsData.teams[0];

      if (team) {
        const teamDetail = await api.getTeam(team.id);
        const updatesData = await api.getWeeklyUpdates(team.id);
        const periodsData = await api.getReportingPeriods();

        setData({
          team: teamDetail.team,
          project: teamDetail.project,
          updates: updatesData.updates,
          periods: periodsData.periods,
          studentProfile
        });
      } else {
        setData({ team: null, project: null, updates: [], periods: [], studentProfile });
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401) router.push('/login');
      else setError('Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function handleCreateProject(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setProposing(true);
    setProposeError(null);
    try {
      const fd = new FormData(e.currentTarget);
      const payload = {
        title: fd.get('title') as string,
        description: fd.get('description') as string,
      };

      if (data?.project && data.project.status === 'REJECTED') {
        // Edit the (rejected) project, then resubmit it through the workflow transition.
        await api.updateProject(data.project.id, payload);
        await api.updateProjectStatus(data.project.id, { status: 'PROPOSED' });
      } else {
        await api.createProject({
          teamId: data?.team.id,
          ...payload
        });
      }

      await load();
    } catch (err: unknown) {
      setProposeError(err instanceof Error ? err.message : 'Could not submit the proposal');
    } finally {
      setProposing(false);
    }
  }

  if (loading) return <LoadingState message="Loading your workspace..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  if (!data?.team) {
    return (
      <div className="space-y-6">
        <PageHeader 
          title="Student Dashboard" 
          description="Welcome to your Service Learning workspace."
        />
        <EmptyState
          icon={Users}
          title="Waiting for Team Assignment"
          description="You have not been assigned to a Service Learning team yet. Once the faculty coordinator assigns you to a team, your project workspace will appear here."
        />
      </div>
    );
  }

  // Several periods can be open at once; the newest is the "current" one and the rest are listed in the Weekly Action card.
  const openPeriods = data.periods
    .filter((p: any) => p.status === 'OPEN')
    .sort((a: any, b: any) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
  const activePeriod = openPeriods[0];
  const updateFor = (periodId: string) => data.updates.find((u: any) => u.reportingPeriodId === periodId);
  const existingUpdate = activePeriod ? updateFor(activePeriod.id) : null;
  const pendingCount = openPeriods.filter((p: any) => {
    const u = updateFor(p.id);
    return !u || u.status === 'DRAFT' || u.status === 'NEEDS_REVISION';
  }).length;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <PageHeader 
        title="Student Dashboard" 
        description={data.studentProfile ? `Welcome back, ${data.studentProfile.name.split(' ')[0]}` : "Manage your Service Learning project"}
      />

      {/* Overview Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <StatCard 
          title="My Team" 
          value={data.team.name} 
          icon={Users} 
        />
        <StatCard 
          title="Project Status" 
          value={data.project ? data.project.status : 'No Project'} 
          icon={FolderKanban}
          description={data.project ? data.project.title : 'Action required'}
        />
        <StatCard 
          title="Current Week" 
          value={activePeriod ? `Week ${activePeriod.weekNumber}` : 'N/A'} 
          icon={CalendarDays}
          description={!activePeriod ? 'No active reporting period'
            : openPeriods.length > 1 ? `${openPeriods.length} periods open, ${pendingCount} need an update`
            : existingUpdate ? `Update ${existingUpdate.status}` : 'Update pending'}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* Main Content Area - Project Workspace */}
        <div className="lg:col-span-2 space-y-8">
          
          <div>
            <SectionHeader title="Project Workspace" description="Your team's central service learning project." />
            
            {!data.project || data.project.status === 'REJECTED' ? (
              <Card className="border-border shadow-sm">
                <CardHeader className="bg-secondary/20 pb-4 border-b border-border/50">
                  <CardTitle className="text-lg">
                    {data.project?.status === 'REJECTED' ? 'Revise Your Project Proposal' : 'Propose a Project'}
                  </CardTitle>
                  <CardDescription>
                    {data.project?.status === 'REJECTED' 
                      ? 'Your previous proposal was rejected. Please update the details and resubmit for faculty approval.' 
                      : 'Submit your team\'s project idea for faculty approval.'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-6">
                  {data.project?.status === 'REJECTED' && data.project?.feedback && (
                    <div className="bg-destructive/10 border border-destructive/20 p-4 mb-6 rounded-lg text-sm text-destructive-foreground">
                      <strong className="block mb-1">Faculty Feedback:</strong>
                      {data.project.feedback}
                    </div>
                  )}
                  <form onSubmit={handleCreateProject} className="space-y-5">
                    {proposeError && <p role="alert" className="text-sm text-destructive">{proposeError}</p>}
                    <div className="space-y-2">
                      <Label htmlFor="title" className="text-foreground/80 font-semibold">Project Title</Label>
                      <Input 
                        id="title"
                        name="title" 
                        required 
                        defaultValue={data.project?.title || ''}
                        placeholder="e.g. Digital Literacy for Senior Citizens"
                        disabled={proposing}
                        className="bg-background"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="description" className="text-foreground/80 font-semibold">Project Description</Label>
                      <Textarea 
                        id="description"
                        name="description" 
                        required 
                        defaultValue={data.project?.description || ''}
                        rows={5}
                        placeholder="Describe the objective, methodology, and expected community impact..."
                        disabled={proposing}
                        className="bg-background resize-none"
                      />
                    </div>
                    <Button type="submit" disabled={proposing} className="w-full sm:w-auto">
                      {proposing ? 'Submitting...' : (data.project ? 'Resubmit Proposal' : 'Submit Proposal')}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            ) : (
              <Card className="border-border shadow-sm overflow-hidden">
                <div className="bg-primary/5 p-6 border-b border-border/50 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-2xl font-bold text-foreground tracking-tight">{data.project.title}</h3>
                    <p className="text-muted-foreground text-sm font-medium">Team {data.team.name}</p>
                  </div>
                  <StatusBadge status={data.project.status as StatusType} className="text-sm px-3 py-1" />
                </div>
                
                <CardContent className="p-6">
                  {data.project.status === 'PROPOSED' && (
                    <div className="bg-info/10 border border-info/20 p-4 mb-6 rounded-lg flex items-start space-x-3">
                      <Clock className="w-5 h-5 text-info mt-0.5 flex-shrink-0" />
                      <div>
                        <p className="font-semibold text-info-foreground">Proposal Under Review</p>
                        <p className="text-sm mt-1 text-info-foreground/80 leading-relaxed">
                          Your project proposal has been submitted. You can begin submitting weekly updates once approved.
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Description & Objectives</Label>
                    <p className="text-foreground/90 leading-relaxed whitespace-pre-wrap">{data.project.description}</p>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
        
        {/* Side Panel - Actions & Current Week */}
        <div className="lg:col-span-1 space-y-8">
          <div>
            <SectionHeader title="Field Visits" />
            <Card className="border-border shadow-sm">
              <CardContent className="p-6">
                <p className="text-sm text-muted-foreground mb-4">Record visits to your community partner and attach photos or documents as evidence.</p>
                <Button className="w-full group" variant="outline" onClick={() => router.push('/student/visits')}>
                  <MapPinned className="w-4 h-4 mr-2" />
                  Open Field Visits
                  <ChevronRight className="w-4 h-4 ml-auto group-hover:translate-x-1 transition-transform" />
                </Button>
              </CardContent>
            </Card>
          </div>
          <div>
            <SectionHeader title="Weekly Action" />
            
            <Card className="border-border shadow-sm">
              <CardContent className="p-6">
                {!activePeriod ? (
                  <div className="text-center py-6 flex flex-col items-center">
                    <CalendarDays className="w-10 h-10 text-muted-foreground/50 mb-3" />
                    <p className="text-muted-foreground font-medium">No active reporting period</p>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div className="bg-secondary/40 p-4 rounded-lg text-center border border-border/50">
                      <p className="text-sm text-muted-foreground font-semibold uppercase tracking-wider mb-1">
                        {openPeriods.length > 1 ? 'Open Periods' : 'Current Period'}
                      </p>
                      {openPeriods.length > 1
                        ? <p className="text-xl font-bold text-foreground">{openPeriods.length} weeks open</p>
                        : <p className="text-xl font-bold text-foreground">Week {activePeriod.weekNumber}</p>}
                    </div>

                    <div className="space-y-3 border-b border-border/50 pb-4">
                      {openPeriods.map((p: any) => {
                        const u = updateFor(p.id);
                        return (
                          <div key={p.id} className="flex items-center justify-between">
                            <span className="text-sm font-medium text-foreground/80">{openPeriods.length > 1 ? `Week ${p.weekNumber}` : 'Status'}</span>
                            {u ? (
                              <StatusBadge status={u.status as StatusType} />
                            ) : (
                              <Badge variant="outline" className="text-muted-foreground">Pending Update</Badge>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <Button
                      className="w-full group"
                      variant={pendingCount === 0 ? "outline" : "default"}
                      onClick={() => router.push('/student/progress')}
                    >
                      <FileEdit className="w-4 h-4 mr-2" />
                      {pendingCount === 0 ? 'View Progress Form' : 'Fill Weekly Update'}
                      <ChevronRight className="w-4 h-4 ml-auto group-hover:translate-x-1 transition-transform" />
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
        
      </div>
    </div>
  );
}
