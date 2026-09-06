'use client';
import { useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { useRouter } from 'next/navigation';

export default function StudentProgressPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const teamsRes = await apiClient.api.teams.$get();
        const teamsData = await teamsRes.json();
        const team = teamsData.teams[0];

        if (!team) {
          setError('No assigned team found.');
          setLoading(false);
          return;
        }

        const periodsRes = await apiClient.api['reporting-periods'].$get();
        const periodsData = await periodsRes.json();
        
        const updatesRes = await apiClient.api.teams[':id']['weekly-updates'].$get({
          param: { id: team.id }
        });
        const updatesData = await updatesRes.json();

        setData({ team, periods: periodsData.periods, updates: updatesData.updates, reviews: updatesData.reviews });
      } catch (err: any) {
        setError(err.message || 'Failed to load progress data');
      } finally {
        setLoading(false);
      }
    }
    load();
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
      // Instead of window.location.reload(), re-fetch updates
      const updatesRes = await apiClient.api.teams[':id']['weekly-updates'].$get({
        param: { id: data.team.id }
      });
      const updatesData = await updatesRes.json();
      setData({ ...data, updates: updatesData.updates, reviews: updatesData.reviews });
      
      // Clear form if submitted
      if (action === 'SUBMIT') {
        (e.target as HTMLFormElement).reset();
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="p-8 text-center animate-pulse">Loading Progress Data...</div>;
  
  if (error) return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="bg-red-50 border-l-4 border-red-500 p-4 mb-4">
        <p className="text-red-700">{error}</p>
        <button onClick={() => window.location.reload()} className="text-sm underline mt-2 text-red-700">Retry</button>
      </div>
    </div>
  );

  const activePeriod = data?.periods?.find((p: any) => p.status === 'OPEN');
  const existingUpdate = activePeriod ? data?.updates?.find((u: any) => u.reportingPeriodId === activePeriod.id) : null;
  const isLocked = existingUpdate?.status === 'SUBMITTED' || existingUpdate?.status === 'REVIEWED';

  return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-3xl font-bold">Weekly Progress Tracking</h1>
        <button onClick={() => router.push('/student/dashboard')} className="text-primary hover:underline">
          &larr; Back to Dashboard
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        <div className="md:col-span-2 space-y-6">
          <div className="bg-white p-6 rounded-lg shadow border">
            <h2 className="text-xl font-bold mb-4">Current Week: {activePeriod?.weekNumber || 'No Active Period'}</h2>
            
            {!activePeriod ? (
              <p className="text-gray-500">There are no open reporting periods at this time.</p>
            ) : (
              <form id="progressForm" className="space-y-4" onSubmit={(e) => handleSubmit(e, 'SUBMIT')}>
                <input type="hidden" name="reportingPeriodId" value={activePeriod.id} />
                
                {isLocked && (
                  <div className="bg-blue-50 text-blue-800 p-3 rounded mb-4 text-sm">
                    This update has been submitted and is currently locked for review.
                  </div>
                )}

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Summary of Progress</label>
                  <input 
                    name="summary" 
                    defaultValue={existingUpdate?.summary || ''}
                    disabled={isLocked || submitting}
                    required
                    placeholder="Brief 1-sentence summary"
                    className="w-full border rounded p-2 text-sm disabled:bg-gray-100" 
                  />
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Work Completed</label>
                  <textarea 
                    name="workCompleted" 
                    defaultValue={existingUpdate?.workCompleted || ''}
                    disabled={isLocked || submitting}
                    required
                    rows={3}
                    placeholder="What specific tasks did the team complete this week?"
                    className="w-full border rounded p-2 text-sm disabled:bg-gray-100" 
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Challenges & Blockers</label>
                  <textarea 
                    name="challenges" 
                    defaultValue={existingUpdate?.challenges || ''}
                    disabled={isLocked || submitting}
                    rows={2}
                    placeholder="Any issues preventing progress?"
                    className="w-full border rounded p-2 text-sm disabled:bg-gray-100" 
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Next Steps</label>
                  <textarea 
                    name="nextSteps" 
                    defaultValue={existingUpdate?.nextSteps || ''}
                    disabled={isLocked || submitting}
                    required
                    rows={2}
                    placeholder="What will the team focus on next week?"
                    className="w-full border rounded p-2 text-sm disabled:bg-gray-100" 
                  />
                </div>

                {!isLocked && (
                  <div className="flex space-x-3 pt-2">
                    <button 
                      type="button" 
                      disabled={submitting}
                      onClick={(e) => {
                        const form = e.currentTarget.closest('form');
                        if (form) handleSubmit({ currentTarget: form, preventDefault: () => {} } as any, 'DRAFT');
                      }}
                      className="px-4 py-2 bg-gray-200 text-gray-800 rounded hover:bg-gray-300 disabled:opacity-50"
                    >
                      Save Draft
                    </button>
                    <button 
                      type="submit" 
                      disabled={submitting}
                      className="px-4 py-2 bg-primary text-white rounded hover:bg-primary/90 disabled:opacity-50"
                    >
                      {submitting ? 'Submitting...' : 'Submit for Review'}
                    </button>
                  </div>
                )}
              </form>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-gray-50 p-6 rounded-lg shadow border">
            <h3 className="font-bold text-lg mb-4">Submission History</h3>
            {(!data?.updates || data.updates.length === 0) ? (
              <p className="text-sm text-gray-500">No previous submissions.</p>
            ) : (
              <ul className="space-y-4">
                {data.updates.map((u: any) => {
                  const period = data.periods.find((p: any) => p.id === u.reportingPeriodId);
                  const review = data.reviews.find((r: any) => r.weeklyUpdateId === u.id);
                  return (
                    <li key={u.id} className="text-sm border-b pb-3 last:border-0">
                      <div className="font-semibold">{period?.weekNumber || 'Unknown Week'}</div>
                      <div className="text-gray-500 mb-1">Status: <span className="font-medium text-gray-900">{u.status}</span></div>
                      {review && (
                        <div className="bg-white p-2 border rounded mt-2 text-xs italic">
                          " {review.remarks} "
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
