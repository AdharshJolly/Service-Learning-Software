'use client';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { ArrowLeft, CheckCircle, Clock, AlertCircle, MessageSquare } from 'lucide-react';

export default function FacultyTeamProgressPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const teamId = params.id;
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
      const res = await apiClient.api['weekly-updates'][':id'].review.$post({
        param: { id: updateId },
        json: {
          remarks: fd.get('remarks') as string,
          status: fd.get('status') as 'REVIEWED' | 'NEEDS_REVISION',
        }
      });
      if (!res.ok) throw new Error('Failed to submit review');
      
      const updatesRes = await apiClient.api.teams[':id']['weekly-updates'].$get({ param: { id: teamId } });
      const updatesData = await updatesRes.json() as any;
      setData({ ...data, updates: updatesData.updates, reviews: updatesData.reviews });
      setReviewingId(null);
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
        <p className="text-muted-foreground font-medium">Loading Team Progress...</p>
      </div>
    </div>
  );

  if (error) return (
    <Card className="max-w-2xl mx-auto mt-8 border-destructive/20 bg-destructive/5">
      <CardContent className="pt-6 text-center text-destructive">
        <AlertCircle className="w-8 h-8 mx-auto mb-2" />
        <p className="font-semibold text-lg">Error</p>
        <p className="mt-2">{error}</p>
        <Button variant="outline" className="mt-4" onClick={() => router.push('/faculty/dashboard')}>Return to Dashboard</Button>
      </CardContent>
    </Card>
  );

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
      <div className="flex items-center justify-between">
        <div>
          <Button variant="ghost" size="sm" onClick={() => router.push('/faculty/dashboard')} className="mb-2 -ml-3 text-muted-foreground">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Dashboard
          </Button>
          <h1 className="text-3xl font-bold tracking-tight">{data.teamDetails.team.name}</h1>
          <p className="text-muted-foreground mt-1">Review weekly progress and provide feedback.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Sidebar - Team Info */}
        <div className="space-y-6 lg:col-span-1">
          <Card>
            <CardHeader>
              <CardTitle>Project Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {data.teamDetails.project ? (
                <div className="space-y-3">
                  <div>
                    <Label className="text-muted-foreground">Title</Label>
                    <p className="font-medium mt-1">{data.teamDetails.project.title}</p>
                  </div>
                  <div>
                    <Label className="text-muted-foreground">Description</Label>
                    <p className="text-sm text-foreground/80 mt-1">{data.teamDetails.project.description}</p>
                  </div>
                  {data.teamDetails.community && (
                    <div>
                      <Label className="text-muted-foreground">Community Partner</Label>
                      <p className="text-sm font-medium mt-1 text-primary">{data.teamDetails.community.name}</p>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground italic">No project proposed yet.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Team Members</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-3">
                {data.teamDetails.members.map((m: any) => (
                  <li key={m.id} className="flex items-center space-x-3 text-sm">
                    <div className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold">
                      {m.name.charAt(0)}
                    </div>
                    <div>
                      <p className="font-medium text-foreground">{m.name}</p>
                      <p className="text-muted-foreground">{m.rollNumber}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        {/* Right Content - Updates */}
        <div className="lg:col-span-2 space-y-6">
          <h2 className="text-2xl font-semibold tracking-tight">Weekly Updates</h2>
          
          {data.updates.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center p-12 text-center text-muted-foreground">
                <Clock className="w-12 h-12 opacity-20 mb-4" />
                <p className="text-lg font-medium text-foreground">No updates submitted</p>
                <p>The team has not started any weekly updates yet.</p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-6">
              {data.updates.sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).map((update: any) => {
                const period = data.periods.find((p: any) => p.id === update.reportingPeriodId);
                const review = data.reviews.find((r: any) => r.weeklyUpdateId === update.id);
                
                return (
                  <Card key={update.id} className={update.status === 'SUBMITTED' && !reviewingId ? 'ring-2 ring-primary/50' : ''}>
                    <CardHeader className="flex flex-row items-center justify-between bg-secondary/20 border-b pb-4">
                      <div className="space-y-1">
                        <CardTitle className="text-xl">{period?.weekNumber || 'Unknown Week'}</CardTitle>
                        <div className="flex items-center space-x-2 mt-2">
                          {getStatusBadge(update.status)}
                        </div>
                      </div>
                      {update.status === 'SUBMITTED' && !reviewingId && (
                        <Button 
                          onClick={() => setReviewingId(update.id)}
                          size="sm"
                        >
                          <MessageSquare className="w-4 h-4 mr-2" />
                          Review Now
                        </Button>
                      )}
                    </CardHeader>
                    <CardContent className="pt-6 space-y-6">
                      <div className="grid gap-4">
                        <div>
                          <Label className="text-base">Summary</Label>
                          {update.status === 'DRAFT' ? (
                            <p className="mt-1 text-muted-foreground italic">They submitted a draft but haven&apos;t marked it &quot;Ready for Review&quot;.</p>
                          ) : (
                            <div className="mt-2 p-3 bg-secondary/30 rounded-md border text-sm">{update.summary}</div>
                          )}
                        </div>
                        {update.status !== 'DRAFT' && (
                          <>
                            <div>
                              <Label className="text-base">Work Completed</Label>
                              <div className="mt-2 p-3 bg-secondary/30 rounded-md border text-sm whitespace-pre-wrap">{update.workCompleted}</div>
                            </div>
                            <div>
                              <Label className="text-base">Challenges</Label>
                              <div className="mt-2 p-3 bg-secondary/30 rounded-md border text-sm whitespace-pre-wrap">{update.challenges || 'None reported.'}</div>
                            </div>
                            <div>
                              <Label className="text-base">Next Steps</Label>
                              <div className="mt-2 p-3 bg-secondary/30 rounded-md border text-sm whitespace-pre-wrap">{update.nextSteps}</div>
                            </div>
                          </>
                        )}
                      </div>

                      {review && (
                        <div className="mt-6 border-t pt-4">
                          <Label className="flex items-center text-primary mb-2">
                            <MessageSquare className="w-4 h-4 mr-2" />
                            Faculty Feedback
                          </Label>
                          <div className="bg-primary/10 border-l-4 border-primary p-4 rounded-r-md">
                            <p className="text-sm text-foreground italic">&quot;{review.remarks}&quot;</p>
                          </div>
                        </div>
                      )}

                      {reviewingId === update.id && (
                        <div className="mt-6 border-t pt-6">
                          <h4 className="font-semibold text-lg mb-4 flex items-center">
                            <MessageSquare className="w-5 h-5 mr-2 text-primary" />
                            Provide Feedback
                          </h4>
                          <form onSubmit={(e) => handleReviewSubmit(e, update.id)} className="space-y-4 bg-secondary/20 p-4 rounded-lg border">
                            <div className="space-y-2">
                              <Label htmlFor={`remarks-${update.id}`}>Remarks</Label>
                              <Textarea 
                                id={`remarks-${update.id}`}
                                name="remarks"
                                required
                                disabled={submitting}
                                rows={4}
                                placeholder="Provide constructive feedback for the team..."
                                className="bg-background"
                              />
                            </div>
                            <div className="flex flex-col sm:flex-row sm:items-center space-y-3 sm:space-y-0 sm:space-x-3 pt-2">
                              <select 
                                name="status" 
                                required 
                                disabled={submitting} 
                                className="flex h-10 w-full sm:w-auto rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                              >
                                <option value="REVIEWED">Mark as Reviewed (Approved)</option>
                                <option value="NEEDS_REVISION">Request Revision (Changes Needed)</option>
                              </select>
                              <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                                {submitting ? 'Submitting...' : 'Submit Review'}
                              </Button>
                              <Button 
                                type="button" 
                                variant="ghost" 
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
