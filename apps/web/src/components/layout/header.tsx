"use client";

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { LogOut, Menu } from 'lucide-react';
import { api, type Role } from '@/lib/api';
import { NAV, isActive } from '@/lib/nav';
import { cn } from '@/lib/utils';
import { ThemeToggle } from '@/components/theme-toggle';
import { NotificationCenter } from '@/components/notifications/notification-center';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTrigger } from '@/components/ui/dialog';

const ROLE_LABEL: Record<Role, string> = { STUDENT: 'Student', FACULTY: 'Faculty', ADMIN: 'Admin' };

export function Header() {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<{ email: string; role: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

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

  useEffect(() => setMenuOpen(false), [pathname]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
      setMenuOpen(false);
      router.push('/login');
    }
  };

  if (pathname === '/login') return null;

  const role = user?.role as Role | undefined;
  const items = role ? NAV[role] ?? [] : [];

  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-surface">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-14 items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-6">
            <Link href="/" aria-label="CHRIST University Service Learning, home" className="flex shrink-0 items-center gap-3 whitespace-nowrap rounded-md max-lg:min-h-11 max-sm:w-11 max-sm:justify-center">
              <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-base font-semibold text-primary-foreground">C</span>
              <span className="hidden flex-col sm:flex">
                <span className="text-sm font-semibold leading-tight text-foreground">CHRIST University</span>
                <span className="text-caption leading-tight text-foreground-muted">Service Learning</span>
              </span>
            </Link>

            {items.length > 0 && (
              <nav aria-label="Primary" className="hidden items-center gap-1 lg:flex">
                {items.map((item) => {
                  const active = isActive(item, pathname);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-md px-3 lg:h-9 text-sm font-medium transition-colors duration-fast',
                        active ? 'bg-selected text-primary-text' : 'text-foreground-muted hover:bg-hover hover:text-foreground'
                      )}
                    >
                      <item.icon className="h-4 w-4" aria-hidden="true" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-1 sm:gap-2">
            <ThemeToggle />
            {user && role && <NotificationCenter role={role} />}

            {user && (
              <>
                <div className="ml-2 hidden border-l border-border pl-4 text-right sm:block">
                  <p className="text-sm font-medium leading-tight text-foreground">{user.email}</p>
                  <p className="text-caption leading-tight text-foreground-muted">{ROLE_LABEL[role as Role] ?? user.role}</p>
                </div>
                <Button variant="ghost" size="icon" onClick={handleLogout} aria-label="Logout" title="Logout" className="max-lg:hidden">
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                </Button>

                <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
                  <DialogTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label="Open menu" className="lg:hidden">
                      <Menu className="h-5 w-5" aria-hidden="true" />
                    </Button>
                  </DialogTrigger>
                  <DialogContent title="Menu" description={`${user.email} · ${ROLE_LABEL[role as Role] ?? user.role}`} size="sm">
                    <nav aria-label="Primary mobile" className="flex flex-col gap-1">
                      {items.map((item) => {
                        const active = isActive(item, pathname);
                        return (
                          <DialogClose asChild key={item.href}>
                            <Link
                              href={item.href}
                              aria-current={active ? 'page' : undefined}
                              className={cn(
                                'inline-flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium',
                                active ? 'bg-selected text-primary-text' : 'text-foreground hover:bg-hover'
                              )}
                            >
                              <item.icon className="h-4 w-4" aria-hidden="true" />
                              {item.label}
                            </Link>
                          </DialogClose>
                        );
                      })}
                    </nav>
                    <Button variant="outline" onClick={handleLogout} className="mt-4 w-full">
                      <LogOut className="h-4 w-4" aria-hidden="true" /> Sign out
                    </Button>
                  </DialogContent>
                </Dialog>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
