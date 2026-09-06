"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';

export default function FacultyDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ teams: any[] } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const teamsRes = await apiClient.api.teams.$get();
        if (!teamsRes.ok) throw new Error('Unauthorized');
        
        setData({
          teams: (await teamsRes.json() as any).teams || [],
        });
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

  if (loading) return <div>Loading Faculty Dashboard...</div>;
  if (!data) return <div>Failed to load</div>;

  return (
    <div className="bg-white p-6 rounded-lg shadow">
      <h2 className="text-2xl font-bold mb-4">Faculty Dashboard</h2>
      <p className="text-gray-700 mb-6">Manage your assigned Service Learning teams.</p>
      
      <div className="border rounded p-4">
        <h3 className="text-xl font-semibold mb-2">Assigned Teams ({data.teams.length})</h3>
        {data.teams.length === 0 ? (
          <p className="text-gray-500">You have no assigned teams.</p>
        ) : (
          <div className="grid gap-4 mt-4">
            {data.teams.map(t => (
              <div key={t.id} className="border p-4 rounded bg-gray-50 flex justify-between items-center">
                <div>
                  <div className="font-bold text-lg mb-1">{t.name}</div>
                  <span className="inline-block bg-blue-100 text-blue-800 text-xs px-2 py-1 rounded">Active</span>
                </div>
                <button 
                  onClick={() => router.push(`/faculty/teams/${t.id}`)}
                  className="bg-primary text-white px-4 py-2 rounded text-sm hover:bg-primary/90"
                >
                  View Progress
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
