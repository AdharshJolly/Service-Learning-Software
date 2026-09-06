"use client";

import { useRouter, usePathname } from 'next/navigation';
import { apiClient } from '@/lib/api-client';

export function Header() {
  const router = useRouter();
  const pathname = usePathname();

  const handleLogout = async () => {
    await apiClient.api.auth.logout.$post();
    router.push('/login');
  };

  if (pathname === '/login') return null;

  return (
    <header className="bg-primary text-white p-4 shadow-md flex justify-between items-center">
      <div>
        <h1 className="text-xl font-bold">CHRIST (Deemed to be University)</h1>
        <p className="text-sm opacity-90">Service Learning Platform</p>
      </div>
      <button 
        onClick={handleLogout}
        className="bg-red-600 hover:bg-red-700 text-white py-1 px-3 rounded text-sm"
      >
        Logout
      </button>
    </header>
  );
}
