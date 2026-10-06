"use client";

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { api, type Role } from '@/lib/api';
import { LogOut, User as UserIcon, Activity, Users, Settings, Home, Menu, MapPinned } from 'lucide-react';
import Link from 'next/link';
import { ThemeToggle } from '@/components/theme-toggle';
import { NotificationCenter } from '@/components/notifications/notification-center';

export function Header() {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<{ email: string; role: string } | null>(null);

  useEffect(() => {
    if (pathname !== '/login') {
      const fetchUser = async () => {
        try {
          const { user } = await api.getMe();
          setUser(user);
        } catch {
          setUser(null);
        }
      };
      fetchUser();
    }
  }, [pathname]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
      router.push('/login');
    }
  };

  if (pathname === '/login') return null;

  return (
    <header className="sticky top-0 z-40 w-full bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 border-b border-border shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between">
          <div className="flex items-center gap-8">
            <Link href="/" className="flex items-center gap-3 group transition-opacity hover:opacity-90">
              <div className="w-9 h-9 bg-primary text-primary-foreground rounded flex items-center justify-center font-bold text-lg shadow-sm">
                C
              </div>
              <div className="hidden sm:flex flex-col">
                <h1 className="text-base font-semibold leading-tight tracking-tight text-foreground">CHRIST University</h1>
                <p className="text-[11px] text-muted-foreground font-medium tracking-wider uppercase">Service Learning</p>
              </div>
            </Link>
            
            {user && (
              <nav className="hidden md:flex items-center gap-1">
                {user.role === 'ADMIN' && (
                  <Link href="/admin/dashboard" className={`px-3 py-2 rounded-md text-sm font-medium transition-all ${pathname.startsWith('/admin') ? 'bg-secondary text-secondary-foreground shadow-sm' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                    <div className="flex items-center gap-2"><Settings className="w-4 h-4" /><span>Admin</span></div>
                  </Link>
                )}
                {user.role === 'FACULTY' && (
                  <Link href="/faculty/dashboard" className={`px-3 py-2 rounded-md text-sm font-medium transition-all ${pathname.startsWith('/faculty') ? 'bg-secondary text-secondary-foreground shadow-sm' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                    <div className="flex items-center gap-2"><Users className="w-4 h-4" /><span>My Teams</span></div>
                  </Link>
                )}
                {user.role === 'STUDENT' && (
                  <>
                    <Link href="/student/dashboard" className={`px-3 py-2 rounded-md text-sm font-medium transition-all ${pathname === '/student/dashboard' ? 'bg-secondary text-secondary-foreground shadow-sm' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                      <div className="flex items-center gap-2"><Home className="w-4 h-4" /><span>Dashboard</span></div>
                    </Link>
                    <Link href="/student/progress" className={`px-3 py-2 rounded-md text-sm font-medium transition-all ${pathname.startsWith('/student/progress') ? 'bg-secondary text-secondary-foreground shadow-sm' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                      <div className="flex items-center gap-2"><Activity className="w-4 h-4" /><span>Progress</span></div>
                    </Link>
                    <Link href="/student/visits" className={`px-3 py-2 rounded-md text-sm font-medium transition-all ${pathname.startsWith('/student/visits') ? 'bg-secondary text-secondary-foreground shadow-sm' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                      <div className="flex items-center gap-2"><MapPinned className="w-4 h-4" /><span>Field Visits</span></div>
                    </Link>
                  </>
                )}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-4">
            <ThemeToggle />
            {user && <NotificationCenter role={user.role as Role} />}
            
            {user && (
              <div className="flex items-center gap-4 border-l border-border pl-4">
                <div className="hidden sm:flex flex-col text-right">
                  <span className="text-sm font-medium text-foreground">{user.email}</span>
                  <span className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">{user.role}</span>
                </div>
                <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center text-secondary-foreground border border-border">
                  <UserIcon className="w-4 h-4" />
                </div>
                
                <button 
                  onClick={handleLogout}
                  className="text-muted-foreground hover:text-destructive flex items-center justify-center w-8 h-8 rounded-md transition-colors hover:bg-destructive/10"
                  title="Logout"
                >
                  <LogOut className="w-4 h-4" />
                  <span className="sr-only">Logout</span>
                </button>
              </div>
            )}
            
            {/* Mobile menu fallback for later */}
            {user && (
              <button className="md:hidden p-2 text-muted-foreground hover:bg-secondary rounded-md">
                <Menu className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
