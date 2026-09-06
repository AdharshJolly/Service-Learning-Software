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
      } catch (e) {
        router.push('/login');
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
          <ul className="list-disc pl-5">
            {data.teams.map(t => (
              <li key={t.id} className="mb-2">
                <strong>{t.name}</strong> 
                <span className="ml-2 inline-block bg-blue-100 text-blue-800 text-xs px-2 rounded">Active</span>
                {/* Additional details could be fetched individually, omitted for basic view */}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
