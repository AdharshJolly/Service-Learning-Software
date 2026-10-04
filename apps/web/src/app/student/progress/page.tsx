'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, Clock, Save, Send, MessageSquare, AlertCircle, FileX2 } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType } from '@/components/ui/status-badge';

export default function StudentProgressPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const router = useRouter();

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const teamsData = await api.getTeams();
      const team = teamsData.teams[0];

      if (!team) {
        setError('No assigned team found. You must be in a team to submit progress.');
        setLoading(false);
        return;
      }

      const periodsData = await api.getReportingPeriods();
      const updatesData = await api.getWeeklyUpdates(team.id);

      setData({ team, periods: periodsData.periods, updates: updatesData.updates, reviews: updatesData.reviews });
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
    setNotice(null);
    try {
      const fd = new FormData(e.currentTarget);
      await api.saveWeeklyUpdate({
        teamId: data.team.id,
        reportingPeriodId: fd.get('reportingPeriodId') as string,
        summary: fd.get('summary') as string,
        workCompleted: fd.get('workCompleted') as string,
        challenges: fd.get('challenges') as string,
        nextSteps: fd.get('nextSteps') as string,
        action,
      });

      const updatesData = await api.getWeeklyUpdates(data.team.id);
      setData({ ...data, updates: updatesData.updates, reviews: updatesData.reviews });
      
    } catch (err: any) {
      setNotice(err.message);
      if (err.status === 409) {
        // The update changed under us (e.g. a teammate submitted it): show the current server state.
        const updatesData = await api.getWeeklyUpdates(data.team.id).catch(() => null);
        if (updatesData) setData({ ...data, updates: updatesData.updates, reviews: updatesData.reviews });
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <LoadingState message="Loading your progress..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const activePeriod = data?.periods?.find((p: any) => p.status === 'OPEN');
  const existingUpdate = activePeriod ? data?.updates?.find((u: any) => u.reportingPeriodId === activePeriod.id) : null;
  const isLocked = existingUpdate?.status === 'SUBMITTED' || existingUpdate?.status === 'REVIEWED';

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="mb-2">
        <Button variant="ghost" size="sm" onClick={() => router.push('/student/dashboard')} className="-ml-3 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader 
        title="Weekly Progress Tracking" 
        description="Submit updates for your team's activities and receive faculty feedback."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Form Area */}
        <div className="lg:col-span-2 space-y-8">
          <div>
            <SectionHeader title={activePeriod ? `Week ${activePeriod.weekNumber} Report` : 'Reporting Closed'} />
            
            <Card className="border-border shadow-sm">
              <CardHeader className="bg-secondary/20 pb-4 border-b border-border/50">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <CardTitle className="text-lg">Progress Update</CardTitle>
                    <CardDescription>
                      {activePeriod ? `Submit your progress for Week ${activePeriod.weekNumber}` : 'No active reporting period'}
                    </CardDescription>
                  </div>
                  {existingUpdate && (
                    <StatusBadge status={existingUpdate.status as StatusType} className="self-start sm:self-auto px-3 py-1 text-sm" />
                  )}
                </div>
              </CardHeader>
              <CardContent className="pt-6">
                {!activePeriod ? (
                  <EmptyState 
                    icon={FileX2}
                    title="No Open Reporting Periods"
                    description="There are no open reporting periods at this time. You will be able to submit an update when the coordinator opens the next week."
                  />
                ) : (
                  <form id="progressForm" key={`${existingUpdate?.id ?? 'new'}-${existingUpdate?.updatedAt ?? ''}`} className="space-y-6" onSubmit={(e) => handleSubmit(e, 'SUBMIT')}>
                    <input type="hidden" name="reportingPeriodId" value={activePeriod.id} />
                    {notice && <p role="alert" className="text-sm text-destructive">{notice}</p>}
                    
                    {isLocked && (
                      <div className="bg-success/10 border border-success/30 text-success-foreground p-4 rounded-lg flex items-start space-x-3 mb-6">
                        <AlertCircle className="w-5 h-5 text-success flex-shrink-0 mt-0.5" />
                        <div>
                          <p className="font-semibold text-sm text-success">Update Locked</p>
                          <p className="text-sm mt-1 text-success/80">This update has been submitted and is currently locked for review. You can no longer edit the contents unless revision is requested.</p>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <Label htmlFor="summary" className="text-foreground/80 font-semibold">Summary of Progress</Label>
                      <Input 
                        id="summary"
                        name="summary" 
                        defaultValue={existingUpdate?.summary || ''}
                        disabled={isLocked || submitting}
                        required
                        placeholder="e.g. Conducted first digital literacy workshop with 15 attendees"
                        className="bg-background"
                      />
                    </div>
                    
                    <div className="space-y-2">
                      <Label htmlFor="workCompleted" className="text-foreground/80 font-semibold">Work Completed</Label>
                      <Textarea 
                        id="workCompleted"
                        name="workCompleted" 
                        defaultValue={existingUpdate?.workCompleted || ''}
                        disabled={isLocked || submitting}
                        required
                        rows={5}
                        placeholder="Detail the specific tasks the team completed this week..."
                        className="bg-background resize-none"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="challenges" className="text-foreground/80 font-semibold">Challenges & Blockers <span className="text-muted-foreground font-normal">(Optional)</span></Label>
                      <Textarea 
                        id="challenges"
                        name="challenges" 
                        defaultValue={existingUpdate?.challenges || ''}
                        disabled={isLocked || submitting}
                        rows={3}
                        placeholder="Were there any issues preventing progress?"
                        className="bg-background resize-none"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="nextSteps" className="text-foreground/80 font-semibold">Next Steps</Label>
                      <Textarea 
                        id="nextSteps"
                        name="nextSteps" 
                        defaultValue={existingUpdate?.nextSteps || ''}
                        disabled={isLocked || submitting}
                        required
                        rows={3}
                        placeholder="What will the team focus on during the upcoming week?"
                        className="bg-background resize-none"
                      />
                    </div>

                    {!isLocked && (
                      <div className="flex flex-col sm:flex-row sm:items-center space-y-3 sm:space-y-0 sm:space-x-3 pt-6 border-t border-border/50">
                        <Button 
                          type="button" 
                          variant="outline"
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
        </div>

        {/* Right Sidebar - History */}
        <div className="lg:col-span-1 space-y-8">
          <div>
            <SectionHeader title="Submission History" />
            <Card className="border-border shadow-sm">
              <CardContent className="p-0">
                {(!data?.updates || data.updates.length === 0) ? (
                  <div className="text-center py-12 text-muted-foreground px-4">
                    <p className="text-sm">No previous submissions.</p>
                  </div>
                ) : (
                  <div className="divide-y divide-border/50">
                    {data.updates.sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).map((u: any) => {
                      const period = data.periods.find((p: any) => p.id === u.reportingPeriodId);
                      const review = data.reviews.find((r: any) => r.weeklyUpdateId === u.id);
                      return (
                        <div key={u.id} className="p-5 hover:bg-muted/30 transition-colors">
                          <div className="flex items-center justify-between mb-3">
                            <div className="font-semibold text-foreground text-sm tracking-tight">Week {period?.weekNumber || '?'}</div>
                            <StatusBadge status={u.status as StatusType} showIcon={false} className="text-xs" />
                          </div>
                          <p className="text-sm text-muted-foreground line-clamp-2 leading-relaxed mb-3">
                            {u.summary}
                          </p>
                          {review && (
                            <div className="mt-3 bg-info/5 p-3 rounded-lg border border-info/20">
                              <div className="flex items-center font-bold mb-1.5 text-[10px] uppercase tracking-widest text-info-foreground/80">
                                <MessageSquare className="w-3.5 h-3.5 mr-1.5" />
                                Faculty Feedback
                              </div>
                              <p className="text-sm text-foreground/90 italic leading-relaxed">&quot;{review.remarks}&quot;</p>
                            </div>
                          )}
                        </div>
                      )
                    })}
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
