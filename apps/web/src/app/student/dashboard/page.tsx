"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';

export default function StudentDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ teams: any[], teamDetails: any | null }>({ teams: [], teamDetails: null });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const teamsRes = await apiClient.api.teams.$get();
        if (!teamsRes.ok) throw new Error('Unauthorized');
        const teamsData = (await teamsRes.json() as any).teams;
        
        let teamDetails = null;
        if (teamsData.length > 0) {
          const detailRes = await apiClient.api.teams[':id'].$get({ param: { id: teamsData[0].id } });
          if (detailRes.ok) teamDetails = await detailRes.json();
        }

        setData({ teams: teamsData, teamDetails });
      } catch (e: any) {
        if (e.message === 'Unauthorized') {
          router.push('/login');
        } else {
          console.error(e);
        }
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [router]);

  if (loading) return <div>Loading Student Dashboard...</div>;
  if (!data) return <div>Failed to load</div>;

  return (
    <div className="bg-white p-6 rounded-lg shadow">
      <h2 className="text-2xl font-bold mb-4">Student Dashboard</h2>
      <p className="text-gray-700 mb-6">Welcome to your Service Learning portal.</p>
      
      {data.teams.length === 0 ? (
        <div className="bg-yellow-50 text-yellow-800 p-4 rounded">You are not assigned to any active teams.</div>
      ) : (
        <>
          <div className="border rounded p-4 mb-4">
            <h3 className="text-xl font-semibold mb-2">My Team</h3>
            <p><strong>Team Name:</strong> {data.teams[0].name}</p>
            {data.teamDetails && (
              <div className="mt-2">
                <p><strong>Members:</strong> {data.teamDetails.members.map((m: any) => m.name).join(', ')}</p>
                <p><strong>Faculty:</strong> {data.teamDetails.faculty.map((f: any) => f.name).join(', ')}</p>
              </div>
            )}
            <button 
              onClick={() => router.push('/student/progress')} 
              className="mt-4 bg-primary text-white py-1 px-3 rounded text-sm"
            >
              View Progress
            </button>
          </div>

          <div className="border rounded p-4">
            <h3 className="text-xl font-semibold mb-2">My Project</h3>
            {data.teamDetails?.project ? (
              <>
                <p><strong>Title:</strong> {data.teamDetails.project.title}</p>
                <p><strong>Status:</strong> {data.teamDetails.project.status}</p>
                <p className="mt-2 text-gray-600">{data.teamDetails.project.description}</p>
              </>
            ) : (
              <div className="mt-2 p-3 border rounded bg-gray-50">
                <p className="text-gray-500 mb-2">No project has been proposed for this team yet.</p>
                <form onSubmit={async (e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  await apiClient.api.projects.$post({
                    json: {
                      teamId: data.teams[0].id,
                      title: fd.get('title') as string,
                      description: fd.get('description') as string,
                    }
                  });
                  window.location.reload();
                }} className="space-y-2">
                  <input name="title" placeholder="Project Title" required className="border p-1 w-full text-sm" />
                  <textarea name="description" placeholder="Description" required className="border p-1 w-full text-sm"></textarea>
                  <button type="submit" className="bg-primary text-white px-2 py-1 rounded text-sm">Create Project</button>
                </form>
              </div>
            )}
            
            {data.teamDetails?.community && (
              <div className="mt-4 pt-4 border-t">
                <h4 className="font-semibold text-gray-800">Community / NGO</h4>
                <p><strong>Name:</strong> {data.teamDetails.community.name}</p>
                <p><strong>Location:</strong> {data.teamDetails.community.location}</p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
