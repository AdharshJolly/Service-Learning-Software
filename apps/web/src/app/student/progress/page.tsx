'use client';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Clock, AlertCircle, CheckCircle, Save, Send, MessageSquare } from 'lucide-react';

export default function StudentProgressPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const teamsRes = await apiClient.api.teams.$get();
      const teamsData = await teamsRes.json();
      const team = (teamsData as any).teams[0];

      if (!team) {
        setError('No assigned team found. You must be in a team to submit progress.');
        setLoading(false);
        return;
      }

      const periodsRes = await apiClient.api['reporting-periods'].$get();
      const periodsData = await periodsRes.json();
      
      const updatesRes = await apiClient.api.teams[':id']['weekly-updates'].$get({
        param: { id: team.id }
      });
      const updatesData = await updatesRes.json();

      setData({ team, periods: (periodsData as any).periods, updates: (updatesData as any).updates, reviews: (updatesData as any).reviews });
    } catch (err: any) {
      setError(err.message || 'Failed to load progress data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>, action: 'DRAFT' | 'SUBMIT') {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const fd = new FormData(e.currentTarget);
      const res = await apiClient.api['weekly-updates'].$post({
        json: {
          teamId: data.team.id,
          reportingPeriodId: fd.get('reportingPeriodId') as string,
          summary: fd.get('summary') as string,
          workCompleted: fd.get('workCompleted') as string,
          challenges: fd.get('challenges') as string,
          nextSteps: fd.get('nextSteps') as string,
          action,
        }
      });
      if (!res.ok) {
        const err = await res.json() as any;
        throw new Error(err.error || 'Failed to submit');
      }
      
      const updatesRes = await apiClient.api.teams[':id']['weekly-updates'].$get({
        param: { id: data.team.id }
      });
      const updatesData = await updatesRes.json();
      setData({ ...data, updates: (updatesData as any).updates, reviews: (updatesData as any).reviews });
      
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return (
    <div className="flex items-center justify-center min-h-[50vh]">
      <div className="animate-pulse flex flex-col items-center space-y-4">
        <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
        <p className="text-muted-foreground font-medium">Loading Progress Data...</p>
      </div>
    </div>
  );
  
  if (error) return (
    <Card className="max-w-2xl mx-auto mt-8 border-destructive/20 bg-destructive/5">
      <CardContent className="pt-6 text-center text-destructive">
        <AlertCircle className="w-8 h-8 mx-auto mb-2" />
        <p className="font-semibold text-lg">Error</p>
        <p className="mt-2">{error}</p>
        <Button variant="outline" className="mt-4" onClick={load}>Retry</Button>
      </CardContent>
    </Card>
  );

  const activePeriod = data?.periods?.find((p: any) => p.status === 'OPEN');
  const existingUpdate = activePeriod ? data?.updates?.find((u: any) => u.reportingPeriodId === activePeriod.id) : null;
  const isLocked = existingUpdate?.status === 'SUBMITTED' || existingUpdate?.status === 'REVIEWED';

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'DRAFT': return <Badge variant="secondary"><Clock className="w-3 h-3 mr-1" /> Draft</Badge>;
      case 'SUBMITTED': return <Badge variant="warning"><AlertCircle className="w-3 h-3 mr-1" /> Pending Review</Badge>;
      case 'REVIEWED': return <Badge variant="success"><CheckCircle className="w-3 h-3 mr-1" /> Reviewed</Badge>;
      case 'NEEDS_REVISION': return <Badge variant="destructive"><AlertCircle className="w-3 h-3 mr-1" /> Needs Revision</Badge>;
      default: return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/student/dashboard')} className="mb-2 -ml-3 text-muted-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Dashboard
        </Button>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">Weekly Progress Tracking</h1>
        <p className="text-muted-foreground mt-1">Submit updates for your team&apos;s activities and receive faculty feedback.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Form Area */}
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader className="border-b border-border bg-secondary/10 pb-6">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-xl">
                    {activePeriod ? `Current Week: ${activePeriod.weekNumber}` : 'No Active Period'}
                  </CardTitle>
                  {existingUpdate && (
                    <div className="mt-2 flex items-center space-x-2">
                      <span className="text-sm font-medium text-muted-foreground">Status:</span>
                      {getStatusBadge(existingUpdate.status)}
                    </div>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              {!activePeriod ? (
                <div className="text-center py-8">
                  <Clock className="w-12 h-12 mx-auto text-muted-foreground/30 mb-4" />
                  <p className="text-foreground/80 font-medium">There are no open reporting periods at this time.</p>
                  <p className="text-sm text-muted-foreground mt-1">You will be able to submit an update when the coordinator opens the next week.</p>
                </div>
              ) : (
                <form id="progressForm" className="space-y-6" onSubmit={(e) => handleSubmit(e, 'SUBMIT')}>
                  <input type="hidden" name="reportingPeriodId" value={activePeriod.id} />
                  
                  {isLocked && (
                    <div className="bg-info-muted border border-info/30 text-info-foreground p-4 rounded-md flex items-start space-x-3">
                      <CheckCircle className="w-5 h-5 text-info flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold text-sm">Update Locked</p>
                        <p className="text-sm mt-1">This update has been submitted and is currently locked for review. You can no longer edit the contents unless revision is requested.</p>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label htmlFor="summary">Summary of Progress</Label>
                    <Input 
                      id="summary"
                      name="summary" 
                      defaultValue={existingUpdate?.summary || ''}
                      disabled={isLocked || submitting}
                      required
                      placeholder="e.g. Conducted first digital literacy workshop with 15 attendees"
                    />
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="workCompleted">Work Completed</Label>
                    <Textarea 
                      id="workCompleted"
                      name="workCompleted" 
                      defaultValue={existingUpdate?.workCompleted || ''}
                      disabled={isLocked || submitting}
                      required
                      rows={4}
                      placeholder="Detail the specific tasks the team completed this week..."
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="challenges">Challenges & Blockers <span className="text-muted-foreground font-normal">(Optional)</span></Label>
                    <Textarea 
                      id="challenges"
                      name="challenges" 
                      defaultValue={existingUpdate?.challenges || ''}
                      disabled={isLocked || submitting}
                      rows={3}
                      placeholder="Were there any issues preventing progress?"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="nextSteps">Next Steps</Label>
                    <Textarea 
                      id="nextSteps"
                      name="nextSteps" 
                      defaultValue={existingUpdate?.nextSteps || ''}
                      disabled={isLocked || submitting}
                      required
                      rows={3}
                      placeholder="What will the team focus on during the upcoming week?"
                    />
                  </div>

                  {!isLocked && (
                    <div className="flex flex-col sm:flex-row sm:items-center space-y-3 sm:space-y-0 sm:space-x-3 pt-4 border-t border-border">
                      <Button 
                        type="button" 
                        variant="secondary"
                        disabled={submitting}
                        onClick={(e) => {
                          const form = e.currentTarget.closest('form');
                          if (form) handleSubmit({ currentTarget: form, preventDefault: () => {} } as any, 'DRAFT');
                        }}
                        className="w-full sm:w-auto"
                      >
                        <Save className="w-4 h-4 mr-2" />
                        Save Draft
                      </Button>
                      <Button 
                        type="submit" 
                        disabled={submitting}
                        className="w-full sm:w-auto"
                      >
                        {submitting ? 'Submitting...' : (
                          <><Send className="w-4 h-4 mr-2" /> Submit for Review</>
                        )}
                      </Button>
                    </div>
                  )}
                </form>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Sidebar - History */}
        <div className="lg:col-span-1 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Submission History</CardTitle>
              <CardDescription>Past updates from this cycle</CardDescription>
            </CardHeader>
            <CardContent>
              {(!data?.updates || data.updates.length === 0) ? (
                <div className="text-center py-6 text-muted-foreground">
                  <p className="text-sm">No previous submissions.</p>
                </div>
              ) : (
                <ul className="space-y-6 relative before:absolute before:inset-0 before:ml-2 before:-translate-x-px md:before:mx-auto md:before:translate-x-0 before:h-full before:w-0.5 before:bg-gradient-to-b before:from-transparent before:via-border before:to-transparent">
                  {data.updates.sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).map((u: any) => {
                    const period = data.periods.find((p: any) => p.id === u.reportingPeriodId);
                    const review = data.reviews.find((r: any) => r.weeklyUpdateId === u.id);
                    return (
                      <li key={u.id} className="relative flex items-center justify-between md:justify-normal md:odd:flex-row-reverse group is-active">
                        <div className="hidden md:flex items-center justify-center w-5 h-5 rounded-full border-2 border-background bg-border group-[.is-active]:bg-primary text-muted-foreground group-[.is-active]:text-primary-foreground shadow shrink-0 md:order-1 md:group-odd:-translate-x-1/2 md:group-even:translate-x-1/2"></div>
                        <div className="w-[calc(100%-2rem)] md:w-[calc(50%-1.5rem)] bg-card p-4 rounded-lg shadow-sm border border-border">
                          <div className="flex items-center justify-between mb-2">
                            <div className="font-bold text-foreground">{period?.weekNumber || 'Unknown Week'}</div>
                          </div>
                          <div className="mb-2">
                            {getStatusBadge(u.status)}
                          </div>
                          {review && (
                            <div className="mt-3 bg-primary/10 p-3 rounded text-sm text-foreground border-l-2 border-primary">
                              <div className="flex items-center font-semibold mb-1 text-xs uppercase tracking-wider text-primary">
                                <MessageSquare className="w-3 h-3 mr-1" />
                                Faculty Feedback
                              </div>
                              <p className="italic">&quot;{review.remarks}&quot;</p>
                            </div>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
