'use client';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { ArrowLeft, Clock, MessageSquare, ClipboardCheck, FolderKanban } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusType } from '@/components/ui/status-badge';

export default function FacultyTeamProgressPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const teamId = params.id;
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [rejectingProject, setRejectingProject] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  useEffect(() => {
    async function load() {
      try {
        const detailRes = await apiClient.api.teams[':id'].$get({ param: { id: teamId } });
        if (!detailRes.ok) throw new Error('Failed to load team details');
        const teamDetails = await detailRes.json();

        const periodsRes = await apiClient.api['reporting-periods'].$get();
        const periodsData = await periodsRes.json() as any;

        const updatesRes = await apiClient.api.teams[':id']['weekly-updates'].$get({ param: { id: teamId } });
        const updatesData = await updatesRes.json() as any;

        setData({
          teamDetails,
          periods: periodsData.periods,
          updates: updatesData.updates,
          reviews: updatesData.reviews
        });
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId]);

  async function handleReviewSubmit(e: React.FormEvent<HTMLFormElement>, updateId: string) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const fd = new FormData(e.currentTarget);
      const remarks = fd.get('remarks') as string;
      const status = fd.get('status') as string;

      const res = await apiClient.api['weekly-updates'][':id'].review.$post({
        param: { id: updateId },
        json: { remarks, status: status as any }
      });

      if (!res.ok) throw new Error('Failed to submit review');
      const reviewData = await res.json() as any;

      setData({
        ...data,
        updates: data.updates.map((u: any) => u.id === updateId ? { ...u, status } : u),
        reviews: [...data.reviews, reviewData.review]
      });
      setReviewingId(null);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSubmitting(false);
    }
  }
  
  async function handleProjectStatus(status: string) {
    if (status === 'REJECTED' && !rejectReason.trim()) {
      alert("Please provide a reason for rejecting the project.");
      return;
    }
    
    try {
      const res = await apiClient.api.projects[':id'].status.$patch({
        param: { id: data.teamDetails.project.id },
        json: { 
          status: status as any,
          feedback: status === 'REJECTED' ? rejectReason : undefined
        }
      });
      if (!res.ok) {
        const errorData = await res.json() as any;
        throw new Error(errorData.error || 'Failed to update project status');
      }
      
      // Update local state
      setData({
        ...data,
        teamDetails: {
          ...data.teamDetails,
          project: {
            ...data.teamDetails.project,
            status,
            feedback: status === 'REJECTED' ? rejectReason : undefined
          }
        }
      });
      setRejectingProject(false);
      setRejectReason('');
    } catch (err: any) {
      alert(err.message);
    }
  }

  if (loading) return <LoadingState message="Loading Team Progress..." />;
  if (error) return <ErrorState message={error} onRetry={() => router.push('/faculty/dashboard')} />;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="mb-2">
        <Button variant="ghost" size="sm" onClick={() => router.push('/faculty/dashboard')} className="-ml-3 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader 
        title={data.teamDetails.team.name}
        description="Review weekly progress and provide feedback."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Sidebar - Team Info */}
        <div className="space-y-8 lg:col-span-1">
          <div>
            <SectionHeader title="Project Details" />
            <Card className="border-border shadow-sm">
              <CardContent className="p-6 space-y-5">
                {data.teamDetails.project ? (
                  <div className="space-y-4">
                    <div>
                      <Label className="text-muted-foreground text-xs uppercase tracking-wider font-semibold">Title</Label>
                      <p className="font-semibold text-foreground mt-1 tracking-tight leading-tight">{data.teamDetails.project.title}</p>
                    </div>
                    <div>
                      <Label className="text-muted-foreground text-xs uppercase tracking-wider font-semibold">Description</Label>
                      <p className="text-sm text-foreground/80 mt-1 leading-relaxed">{data.teamDetails.project.description}</p>
                    </div>
                    {data.teamDetails.community && (
                      <div>
                        <Label className="text-muted-foreground text-xs uppercase tracking-wider font-semibold">Community Partner</Label>
                        <p className="text-sm font-medium mt-1 text-primary">{data.teamDetails.community.name}</p>
                      </div>
                    )}
                    <div className="pt-2 flex items-center justify-between">
                      <StatusBadge status={data.teamDetails.project.status as StatusType} className="w-fit" />
                      {data.teamDetails.project.status === 'PROPOSED' && !rejectingProject && (
                        <div className="flex gap-2 mt-4 sm:mt-0">
                          <Button size="sm" variant="default" onClick={() => handleProjectStatus('APPROVED')}>
                            Approve
                          </Button>
                          <Button size="sm" variant="destructive" onClick={() => setRejectingProject(true)}>
                            Reject
                          </Button>
                        </div>
                      )}
                    </div>
                    {rejectingProject && (
                      <div className="mt-4 p-4 border border-border/60 rounded-lg bg-secondary/10 space-y-3">
                        <Label>Reason for Rejection</Label>
                        <Textarea
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Explain what the team needs to fix..."
                          className="bg-background resize-none"
                          rows={3}
                        />
                        <div className="flex gap-2 justify-end">
                          <Button size="sm" variant="ghost" onClick={() => {
                            setRejectingProject(false);
                            setRejectReason('');
                          }}>
                            Cancel
                          </Button>
                          <Button size="sm" variant="destructive" onClick={() => handleProjectStatus('REJECTED')}>
                            Confirm Rejection
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <EmptyState 
                    icon={FolderKanban}
                    title="No Project"
                    description="The team has not proposed a project yet."
                    className="p-6 border-none min-h-[200px]"
                  />
                )}
              </CardContent>
            </Card>
          </div>

          <div>
            <SectionHeader title="Team Members" />
            <Card className="border-border shadow-sm">
              <CardContent className="p-0">
                <div className="divide-y divide-border/60">
                  {data.teamDetails.members.map((m: any) => (
                    <div key={m.id} className="flex items-center space-x-3 p-4 hover:bg-muted/30 transition-colors">
                      <div className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold shadow-sm">
                        {m.name.charAt(0)}
                      </div>
                      <div>
                        <p className="font-semibold text-foreground text-sm tracking-tight">{m.name}</p>
                        <p className="text-xs text-muted-foreground">{m.rollNumber}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Right Content - Updates */}
        <div className="lg:col-span-2 space-y-6">
          <SectionHeader title="Weekly Updates" />
          
          {data.updates.length === 0 ? (
            <EmptyState 
              icon={Clock}
              title="No Updates Submitted"
              description="The team has not submitted any weekly updates yet."
            />
          ) : (
            <div className="space-y-6">
              {data.updates.sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).map((update: any) => {
                const period = data.periods.find((p: any) => p.id === update.reportingPeriodId);
                const review = data.reviews.find((r: any) => r.weeklyUpdateId === update.id);
                
                return (
                  <Card key={update.id} className={`border-border shadow-sm overflow-hidden ${update.status === 'SUBMITTED' && !reviewingId ? 'ring-1 ring-primary/50' : ''}`}>
                    <CardHeader className="flex flex-row items-center justify-between bg-secondary/20 border-b border-border/50 pb-4">
                      <div className="space-y-1.5">
                        <CardTitle className="text-lg">Week {period?.weekNumber || 'Unknown'}</CardTitle>
                        <div className="flex items-center">
                          <StatusBadge status={update.status as StatusType} />
                        </div>
                      </div>
                      {update.status === 'SUBMITTED' && !reviewingId && (
                        <Button 
                          onClick={() => setReviewingId(update.id)}
                          size="sm"
                          className="shadow-sm"
                        >
                          <ClipboardCheck className="w-4 h-4 mr-2" />
                          Review
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="pt-6 space-y-6">
                      <div className="grid gap-5">
                        <div>
                          <Label className="text-foreground/80 font-semibold mb-2 block">Summary</Label>
                          {update.status === 'DRAFT' ? (
                            <p className="text-muted-foreground italic text-sm">They submitted a draft but haven&apos;t marked it &quot;Ready for Review&quot;.</p>
                          ) : (
                            <div className="p-4 bg-background rounded-md border border-border/60 text-sm leading-relaxed">{update.summary}</div>
                          )}
                        </div>
                        {update.status !== 'DRAFT' && (
                          <>
                            <div>
                              <Label className="text-foreground/80 font-semibold mb-2 block">Work Completed</Label>
                              <div className="p-4 bg-background rounded-md border border-border/60 text-sm whitespace-pre-wrap leading-relaxed">{update.workCompleted}</div>
                            </div>
                            <div>
                              <Label className="text-foreground/80 font-semibold mb-2 block">Challenges</Label>
                              <div className="p-4 bg-background rounded-md border border-border/60 text-sm whitespace-pre-wrap leading-relaxed">{update.challenges || 'None reported.'}</div>
                            </div>
                            <div>
                              <Label className="text-foreground/80 font-semibold mb-2 block">Next Steps</Label>
                              <div className="p-4 bg-background rounded-md border border-border/60 text-sm whitespace-pre-wrap leading-relaxed">{update.nextSteps}</div>
                            </div>
                          </>
                        )}
                      </div>

                      {review && (
                        <div className="mt-8 border-t border-border/60 pt-6">
                          <Label className="flex items-center text-primary mb-3 font-semibold">
                            <MessageSquare className="w-4 h-4 mr-2" />
                            Faculty Feedback
                          </Label>
                          <div className="bg-primary/5 border-l-4 border-primary p-4 rounded-r-lg">
                            <p className="text-sm text-foreground/90 italic leading-relaxed">&quot;{review.remarks}&quot;</p>
                          </div>
                        </div>
                      )}

                      {reviewingId === update.id && (
                        <div className="mt-8 border-t border-border/60 pt-6">
                          <h4 className="font-semibold text-lg mb-4 flex items-center text-foreground">
                            <MessageSquare className="w-5 h-5 mr-2 text-primary" />
                            Provide Feedback
                          </h4>
                          <form onSubmit={(e) => handleReviewSubmit(e, update.id)} className="space-y-4 bg-secondary/20 p-5 rounded-xl border border-border/60">
                            <div className="space-y-2">
                              <Label htmlFor={`remarks-${update.id}`} className="text-foreground/80 font-semibold">Remarks</Label>
                              <Textarea 
                                id={`remarks-${update.id}`}
                                name="remarks"
                                required
                                disabled={submitting}
                                rows={4}
                                placeholder="Provide constructive feedback for the team..."
                                className="bg-background resize-none"
                              />
                            </div>
                            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2">
                              <select 
                                name="status" 
                                required 
                                disabled={submitting} 
                                className="flex h-10 w-full sm:w-auto rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <option value="REVIEWED">Mark as Reviewed (Approved)</option>
                                <option value="NEEDS_REVISION">Request Revision (Changes Needed)</option>
                              </select>
                              <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                                {submitting ? 'Submitting...' : 'Submit Review'}
                              </Button>
                              <Button 
                                type="button" 
                                variant="outline" 
                                onClick={() => setReviewingId(null)}
                                className="w-full sm:w-auto"
                              >
                                Cancel
                              </Button>
                            </div>
                          </form>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
