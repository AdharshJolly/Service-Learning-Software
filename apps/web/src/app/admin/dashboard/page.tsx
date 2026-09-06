"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import Link from 'next/link';

export default function AdminDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ cycles: any[], teams: any[], students: any[], faculty: any[] } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const [cyclesRes, teamsRes, studentsRes, facultyRes] = await Promise.all([
          apiClient.api.cycles.$get(),
          apiClient.api.teams.$get(),
          apiClient.api.students.$get(),
          apiClient.api.faculty.$get(),
        ]);
        
        if (!cyclesRes.ok) throw new Error('Unauthorized');

        setData({
          cycles: (await cyclesRes.json() as any).cycles || [],
          teams: (await teamsRes.json() as any).teams || [],
          students: (await studentsRes.json() as any).students || [],
          faculty: (await facultyRes.json() as any).faculty || [],
        });
      } catch (e) {
        router.push('/login');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [router]);

  if (loading) return <div>Loading Admin Dashboard...</div>;
  if (!data) return <div>Failed to load</div>;

  return (
    <div className="bg-white p-6 rounded-lg shadow">
      <h2 className="text-2xl font-bold mb-4">Coordinator / Admin Dashboard</h2>
      
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="border rounded p-4 bg-gray-50">
          <h3 className="text-sm font-semibold text-gray-500 uppercase">Active Cycles</h3>
          <p className="text-2xl font-bold text-primary">{data.cycles.length}</p>
        </div>
        <div className="border rounded p-4 bg-gray-50">
          <h3 className="text-sm font-semibold text-gray-500 uppercase">Total Teams</h3>
          <p className="text-2xl font-bold text-primary">{data.teams.length}</p>
        </div>
        <div className="border rounded p-4 bg-gray-50">
          <h3 className="text-sm font-semibold text-gray-500 uppercase">Total Students</h3>
          <p className="text-2xl font-bold text-primary">{data.students.length}</p>
        </div>
        <div className="border rounded p-4 bg-gray-50">
          <h3 className="text-sm font-semibold text-gray-500 uppercase">Total Faculty</h3>
          <p className="text-2xl font-bold text-primary">{data.faculty.length}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="border rounded p-4">
          <h3 className="text-xl font-semibold mb-2 border-b pb-2">Recent Teams</h3>
          <ul className="space-y-2 mt-2">
            {data.teams.length === 0 ? <li className="text-gray-500">No teams found</li> : data.teams.map(t => (
              <li key={t.id} className="flex justify-between items-center bg-gray-50 p-2 rounded">
                <span>{t.name}</span>
                <span className="text-xs text-gray-400">{t.id}</span>
              </li>
            ))}
          </ul>
        </div>
        
        <div className="border rounded p-4">
          <h3 className="text-xl font-semibold mb-2 border-b pb-2">Actions</h3>
          <div className="flex flex-col space-y-4 mt-2">
             
             <div className="p-3 border rounded">
               <h4 className="font-bold mb-2">Create Cycle</h4>
               <form onSubmit={async (e) => {
                 e.preventDefault();
                 const fd = new FormData(e.currentTarget);
                 await apiClient.api.cycles.$post({
                   json: {
                     name: fd.get('name') as string,
                     academicYear: '2026-2027',
                     department: 'Computer Science',
                     startDate: new Date().toISOString(),
                     endDate: new Date().toISOString(),
                   }
                 });
                 window.location.reload();
               }} className="flex space-x-2">
                 <input name="name" placeholder="Cycle Name" required className="border p-1 text-sm flex-1" />
                 <button type="submit" className="bg-primary text-white px-2 py-1 text-sm rounded">Create</button>
               </form>
             </div>

             <div className="p-3 border rounded">
               <h4 className="font-bold mb-2">Create Team</h4>
               <form onSubmit={async (e) => {
                 e.preventDefault();
                 const fd = new FormData(e.currentTarget);
                 await apiClient.api.teams.$post({
                   json: {
                     name: fd.get('name') as string,
                     cycleId: data.cycles[0]?.id || '',
                   }
                 });
                 window.location.reload();
               }} className="flex space-x-2">
                 <input name="name" placeholder="Team Name" required className="border p-1 text-sm flex-1" />
                 <button type="submit" className="bg-primary text-white px-2 py-1 text-sm rounded">Create</button>
               </form>
             </div>

          </div>
        </div>
      </div>
    </div>
  );
}
