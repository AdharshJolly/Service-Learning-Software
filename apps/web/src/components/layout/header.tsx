"use client";

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { LogOut, User as UserIcon, Activity, Users, Settings, Home } from 'lucide-react';
import Link from 'next/link';
import { ThemeToggle } from '@/components/theme-toggle';

export function Header() {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<{ email: string; role: string } | null>(null);

  useEffect(() => {
    if (pathname !== '/login') {
      const fetchUser = async () => {
        try {
          const res = await apiClient.api.me.$get();
          if (res.ok) {
            const data = await res.json() as any;
            if (data && 'user' in data) {
              setUser(data.user);
            }
          }
        } catch (e) {
          // silent fail
        }
      };
      fetchUser();
    }
  }, [pathname]);

  const handleLogout = async () => {
    await apiClient.api.auth.logout.$post();
    router.push('/login');
  };

  if (pathname === '/login') return null;

  return (
    <header className="bg-primary text-primary-foreground shadow-md border-b border-primary/20 flex-shrink-0">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          <div className="flex items-center space-x-8">
            <Link href="/" className="flex items-center space-x-3 group">
              <div className="w-8 h-8 bg-primary-foreground rounded-sm flex items-center justify-center text-primary font-bold text-xl shadow-sm transition-transform group-hover:scale-105">
                C
              </div>
              <div>
                <h1 className="text-lg font-bold leading-tight tracking-tight">CHRIST University</h1>
                <p className="text-xs text-primary-foreground/80 font-medium tracking-wide uppercase">Service Learning</p>
              </div>
            </Link>
            
            {user && (
              <nav className="hidden md:flex space-x-1">
                {user.role === 'ADMIN' && (
                  <Link href="/admin/dashboard" className={`px-3 py-2 rounded-md text-sm font-medium transition-colors ${pathname.startsWith('/admin') ? 'bg-primary-foreground/15 text-primary-foreground' : 'text-primary-foreground/80 hover:bg-primary-foreground/10 hover:text-primary-foreground'}`}>
                    <div className="flex items-center space-x-2"><Settings className="w-4 h-4" /><span>Admin</span></div>
                  </Link>
                )}
                {user.role === 'FACULTY' && (
                  <Link href="/faculty/dashboard" className={`px-3 py-2 rounded-md text-sm font-medium transition-colors ${pathname.startsWith('/faculty') ? 'bg-primary-foreground/15 text-primary-foreground' : 'text-primary-foreground/80 hover:bg-primary-foreground/10 hover:text-primary-foreground'}`}>
                    <div className="flex items-center space-x-2"><Users className="w-4 h-4" /><span>My Teams</span></div>
                  </Link>
                )}
                {user.role === 'STUDENT' && (
                  <>
                    <Link href="/student/dashboard" className={`px-3 py-2 rounded-md text-sm font-medium transition-colors ${pathname === '/student/dashboard' ? 'bg-primary-foreground/15 text-primary-foreground' : 'text-primary-foreground/80 hover:bg-primary-foreground/10 hover:text-primary-foreground'}`}>
                      <div className="flex items-center space-x-2"><Home className="w-4 h-4" /><span>Dashboard</span></div>
                    </Link>
                    <Link href="/student/progress" className={`px-3 py-2 rounded-md text-sm font-medium transition-colors ${pathname.startsWith('/student/progress') ? 'bg-primary-foreground/15 text-primary-foreground' : 'text-primary-foreground/80 hover:bg-primary-foreground/10 hover:text-primary-foreground'}`}>
                      <div className="flex items-center space-x-2"><Activity className="w-4 h-4" /><span>Progress</span></div>
                    </Link>
                  </>
                )}
              </nav>
            )}
          </div>

          <div className="flex items-center space-x-3">
            <ThemeToggle />
            
            {user && (
              <div className="hidden sm:flex items-center space-x-3 text-sm border-l border-primary-foreground/20 pl-4 ml-1">
                <div className="flex flex-col text-right">
                  <span className="font-medium text-primary-foreground">{user.email}</span>
                  <span className="text-[10px] text-primary-foreground/70 font-bold uppercase tracking-wider">{user.role}</span>
                </div>
                <div className="bg-primary-foreground/10 p-1.5 rounded-full">
                  <UserIcon className="w-5 h-5 text-primary-foreground/90" />
                </div>
              </div>
            )}
            
            <button 
              onClick={handleLogout}
              className="text-primary-foreground/80 hover:text-primary-foreground flex items-center space-x-1 px-2 py-1 rounded-md transition-colors hover:bg-primary-foreground/10 ml-2"
              title="Logout"
            >
              <LogOut className="w-5 h-5" />
              <span className="sr-only sm:not-sr-only sm:text-sm font-medium ml-1">Logout</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
