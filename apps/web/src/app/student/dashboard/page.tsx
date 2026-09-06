"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { AlertCircle, Clock, CheckCircle, ChevronRight, Activity, CalendarDays, Users, LayoutDashboard } from 'lucide-react';

export default function StudentDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ team: any, project: any, updates: any[], periods: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const teamsRes = await apiClient.api.teams.$get();
      const teamsData = await teamsRes.json() as any;
      const team = teamsData.teams[0]; // Assuming student is mapped to one team for now

      if (team) {
        const detailRes = await apiClient.api.teams[':id'].$get({ param: { id: team.id } });
        const teamDetail = await detailRes.json() as any;
        
        const updatesRes = await apiClient.api.teams[':id']['weekly-updates'].$get({ param: { id: team.id } });
        const updatesData = await updatesRes.json() as any;
        
        const periodsRes = await apiClient.api['reporting-periods'].$get();
        const periodsData = await periodsRes.json() as any;

        setData({
          team: teamDetail.team,
          project: teamDetail.project,
          updates: updatesData.updates,
          periods: periodsData.periods
        });
      } else {
        setData({ team: null, project: null, updates: [], periods: [] });
      }
    } catch (err: any) {
      if (err.message === 'Unauthorized') router.push('/login');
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
    try {
      const fd = new FormData(e.currentTarget);
      const res = await apiClient.api.projects.$post({
        json: {
          teamId: data?.team.id,
          title: fd.get('title') as string,
          description: fd.get('description') as string,
        }
      });
      if (!res.ok) throw new Error('Failed to propose project');
      await load();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setProposing(false);
    }
  }

  if (loading) return (
    <div className="flex items-center justify-center min-h-[50vh]">
      <div className="animate-pulse flex flex-col items-center space-y-4">
        <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
        <p className="text-muted-foreground font-medium">Loading Dashboard...</p>
      </div>
    </div>
  );
  
  if (error) return (
    <Card className="max-w-2xl mx-auto mt-8 border-destructive/20 bg-destructive/5">
      <CardContent className="pt-6 text-center text-destructive">
        <AlertCircle className="w-8 h-8 mx-auto mb-2 text-destructive" />
        <p className="font-semibold text-lg">Error</p>
        <p className="mt-2">{error}</p>
        <Button variant="outline" className="mt-4" onClick={load}>Retry</Button>
      </CardContent>
    </Card>
  );

  if (!data?.team) {
    return (
      <div className="max-w-3xl mx-auto space-y-8">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Student Dashboard</h2>
        </div>
        <div className="bg-warning-muted border border-warning/20 p-8 rounded-xl shadow-sm text-center">
          <Clock className="w-12 h-12 text-warning mx-auto mb-4" />
          <h3 className="text-xl font-bold text-foreground">Waiting for Team Assignment</h3>
          <p className="mt-2 text-muted-foreground">
            You have not been assigned to a Service Learning team yet. 
            Once the faculty coordinator assigns you to a team, your project workspace will appear here.
          </p>
        </div>
      </div>
    );
  }

  const activePeriod = data.periods.find((p: any) => p.status === 'OPEN');
  const existingUpdate = activePeriod ? data.updates.find((u: any) => u.reportingPeriodId === activePeriod.id) : null;

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      <div>
        <h2 className="text-3xl font-bold tracking-tight">Student Dashboard</h2>
        <p className="text-muted-foreground mt-2">Manage your Service Learning project and track weekly progress.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Column: Context */}
        <div className="space-y-6 lg:col-span-1">
          <Card>
            <CardHeader className="pb-4 border-b border-border">
              <CardTitle className="text-lg">My Team</CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="space-y-4">
                <div>
                  <Label className="text-muted-foreground text-xs uppercase tracking-wider">Team Name</Label>
                  <p className="font-semibold text-base mt-1">{data.team.name}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-primary/5 border-primary/20">
            <CardHeader className="pb-4">
              <CardTitle className="text-lg flex items-center">
                <Activity className="w-5 h-5 mr-2 text-primary" />
                This Week&apos;s Action
              </CardTitle>
            </CardHeader>
            <CardContent>
              {!activePeriod ? (
                <div className="text-center py-4">
                  <p className="text-sm font-medium">No active reporting period.</p>
                </div>
              ) : (
                <div className="space-y-4 text-center">
                  <div>
                    <Badge variant="outline" className="mb-2">Week {activePeriod.weekNumber}</Badge>
                    <p className="text-sm font-medium">
                      {existingUpdate ? `Status: ${existingUpdate.status}` : 'Update Required'}
                    </p>
                  </div>
                  <Button 
                    className="w-full" 
                    onClick={() => router.push('/student/progress')}
                  >
                    Go to Progress Form
                    <ChevronRight className="w-4 h-4 ml-1" />
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Project & Details */}
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader className="border-b border-border bg-secondary/10 pb-6">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-xl">Project Workspace</CardTitle>
                  <CardDescription className="mt-1">
                    {data.project ? 'Your approved Service Learning project.' : 'You need to propose a project for faculty approval.'}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              {!data.project ? (
                <div className="bg-secondary/30 p-6 rounded-lg border border-border">
                  <h3 className="font-semibold text-lg mb-4">Propose Project Idea</h3>
                  <form onSubmit={handleCreateProject} className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="title">Project Title</Label>
                      <Input 
                        id="title"
                        name="title" 
                        required 
                        placeholder="e.g. Digital Literacy for Senior Citizens"
                        disabled={proposing}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="description">Project Description</Label>
                      <Textarea 
                        id="description"
                        name="description" 
                        required 
                        rows={4}
                        placeholder="Describe the objective, methodology, and expected impact..."
                        disabled={proposing}
                      />
                    </div>
                    <Button type="submit" disabled={proposing}>
                      {proposing ? 'Submitting Proposal...' : 'Submit Proposal for Approval'}
                    </Button>
                  </form>
                </div>
              ) : (
                <div className="space-y-6">
                  {data.project.status === 'PENDING' && (
                    <div className="bg-info-muted border-l-4 border-info p-4 mb-6 rounded-r-md">
                      <div className="flex items-start">
                        <Clock className="w-5 h-5 text-info mt-0.5 mr-3 flex-shrink-0" />
                        <div>
                          <p className="font-semibold text-info-foreground">Proposal Under Review</p>
                          <p className="text-sm mt-1 text-info-foreground">Your project proposal has been submitted and is awaiting faculty approval.</p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-4">
                    <div>
                      <Label className="text-muted-foreground">Title</Label>
                      <h3 className="text-xl font-bold mt-1 text-foreground">{data.project.title}</h3>
                    </div>
                    <div>
                      <Label className="text-muted-foreground">Description</Label>
                      <p className="mt-1 text-foreground/80 leading-relaxed">{data.project.description}</p>
                    </div>
                    <div className="pt-4 border-t border-border">
                      <Badge variant={data.project.status === 'APPROVED' ? 'success' : 'secondary'}>
                        {data.project.status}
                      </Badge>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
