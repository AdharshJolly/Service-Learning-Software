'use client';
import { useEffect, useState, use } from 'react';
import { apiClient } from '@/lib/api-client';
import { useRouter } from 'next/navigation';

export default function FacultyTeamProgressPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const { id: teamId } = use(params);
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
        const periodsData = await periodsRes.json();

        const updatesRes = await apiClient.api.teams[':id']['weekly-updates'].$get({ param: { id: teamId } });
        const updatesData = await updatesRes.json();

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
      const updatesData = await updatesRes.json();
      setData({ ...data, updates: updatesData.updates, reviews: updatesData.reviews });
      setReviewingId(null);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="p-8 text-center animate-pulse">Loading Team Progress...</div>;
  if (error) return (
    <div className="p-8 max-w-4xl mx-auto">
      <div className="bg-red-50 border-l-4 border-red-500 p-4">
        <p className="text-red-700">{error}</p>
        <button onClick={() => router.push('/faculty/dashboard')} className="text-sm underline mt-2 text-red-700">Back</button>
      </div>
    </div>
  );

  return (
    <div className="p-8 max-w-5xl mx-auto">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-3xl font-bold">Team Progress: {data.teamDetails.team.name}</h1>
        <button onClick={() => router.push('/faculty/dashboard')} className="text-primary hover:underline">
          &larr; Back to Dashboard
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="space-y-6">
          <div className="bg-white p-6 rounded-lg shadow border">
            <h3 className="font-bold text-lg mb-2">Project Details</h3>
            {data.teamDetails.project ? (
              <>
                <p className="font-semibold">{data.teamDetails.project.title}</p>
                <p className="text-sm text-gray-600 mt-1">{data.teamDetails.project.description}</p>
                {data.teamDetails.community && (
                  <div className="mt-3 text-sm">
                    <strong>NGO:</strong> {data.teamDetails.community.name}
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-gray-500">No project proposed.</p>
            )}

            <h3 className="font-bold text-lg mt-4 mb-2">Members</h3>
            <ul className="text-sm space-y-1">
              {data.teamDetails.members.map((m: any) => (
                <li key={m.id}>{m.name} ({m.rollNumber})</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="md:col-span-2 space-y-6">
          <h2 className="text-2xl font-bold mb-4">Weekly Updates</h2>
          
          {data.updates.length === 0 ? (
            <div className="bg-white p-6 rounded-lg shadow border text-gray-500">
              No weekly updates have been started by this team yet.
            </div>
          ) : (
            data.updates.sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).map((update: any) => {
              const period = data.periods.find((p: any) => p.id === update.reportingPeriodId);
              const review = data.reviews.find((r: any) => r.weeklyUpdateId === update.id);
              
              return (
                <div key={update.id} className="bg-white p-6 rounded-lg shadow border">
                  <div className="flex justify-between items-start mb-4 border-b pb-4">
                    <div>
                      <h3 className="font-bold text-xl">{period?.weekNumber || 'Unknown Week'}</h3>
                      <p className="text-sm text-gray-500">
                        Status: <span className="font-semibold text-gray-800">{update.status}</span>
                      </p>
                    </div>
                    {update.status === 'SUBMITTED' && !reviewingId && (
                      <button 
                        onClick={() => setReviewingId(update.id)}
                        className="bg-primary text-white px-3 py-1 rounded text-sm hover:bg-primary/90"
                      >
                        Review Update
                      </button>
                    )}
                  </div>
                  
                  <div className="space-y-4 text-sm">
                    <div>
                      <h4 className="font-semibold text-gray-700">Summary</h4>
                      <p className="mt-1 bg-gray-50 p-2 rounded">{update.summary}</p>
                    </div>
                    <div>
                      <h4 className="font-semibold text-gray-700">Work Completed</h4>
                      <p className="mt-1 bg-gray-50 p-2 rounded whitespace-pre-wrap">{update.workCompleted}</p>
                    </div>
                    <div>
                      <h4 className="font-semibold text-gray-700">Challenges</h4>
                      <p className="mt-1 bg-gray-50 p-2 rounded whitespace-pre-wrap">{update.challenges || 'None reported.'}</p>
                    </div>
                    <div>
                      <h4 className="font-semibold text-gray-700">Next Steps</h4>
                      <p className="mt-1 bg-gray-50 p-2 rounded whitespace-pre-wrap">{update.nextSteps}</p>
                    </div>
                  </div>

                  {review && (
                    <div className="mt-6 border-t pt-4">
                      <h4 className="font-semibold text-gray-700">Faculty Feedback</h4>
                      <p className="mt-2 text-sm italic border-l-4 border-blue-500 pl-3">"{review.remarks}"</p>
                    </div>
                  )}

                  {reviewingId === update.id && (
                    <div className="mt-6 border-t pt-4">
                      <h4 className="font-semibold text-gray-800 mb-3">Add Review</h4>
                      <form onSubmit={(e) => handleReviewSubmit(e, update.id)} className="space-y-3">
                        <textarea 
                          name="remarks"
                          required
                          disabled={submitting}
                          rows={3}
                          placeholder="Provide constructive feedback..."
                          className="w-full border p-2 rounded text-sm"
                        ></textarea>
                        <div className="flex items-center space-x-3">
                          <select name="status" required disabled={submitting} className="border p-2 rounded text-sm">
                            <option value="REVIEWED">Mark as Reviewed</option>
                            <option value="NEEDS_REVISION">Request Revision</option>
                          </select>
                          <button type="submit" disabled={submitting} className="bg-primary text-white px-4 py-2 rounded text-sm disabled:opacity-50">
                            {submitting ? 'Submitting...' : 'Submit Review'}
                          </button>
                          <button type="button" onClick={() => setReviewingId(null)} className="text-gray-500 text-sm hover:underline">
                            Cancel
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
