"use client";

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { PortalIcon } from '@/components/ui/portal-icon';
import { ArrowLeft, LogOut, Menu, X } from 'lucide-react';
import { api, ApiError, ME_CHANGED_EVENT, type Role } from '@/lib/api';
import { isActive, visibleNav, type NavItem } from '@/lib/nav';
import { cn } from '@/lib/utils';
import { ThemeToggle } from '@/components/theme-toggle';
import { NotificationCenter } from '@/components/notifications/notification-center';
import { Button } from '@/components/ui/button';
import { StudentSync } from '@/components/field-work/student-sync';
import { checkOfflineOwner, clearOfflineAccess } from '@/lib/offline-student';
import { PageTitleSlotContext } from './page-title-slot';

const ROLE_LABEL: Record<Role, string> = { STUDENT: 'Student', FACULTY: 'Faculty', ADMIN: 'Admin' };

/** Pages that render without the rail and context bar. */
const BARE_PATHS = new Set(['/', '/login', '/accept-invite', '/reset-password']);

const RAIL_FOCUS = 'focus-visible:outline-focus';

function RailLogo({ className }: Readonly<{ className?: string }>) {
  return (
    <Image src="/images/christ-logo-white.png" alt="CHRIST (Deemed to be University)" width={300} height={100} priority className={cn('h-auto', className)} />
  );
}

function RailNav({ items, pathname, onNavigate }: Readonly<{ items: NavItem[]; pathname: string; onNavigate?: () => void }>) {
  return (
    <nav aria-label="Primary" className="flex flex-col gap-1.5">
      {items.map((item) => {
        const active = isActive(item, pathname);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'relative flex h-11 items-center gap-3 rounded-full px-4 text-sm transition-colors duration-fast max-lg:min-h-11',
              RAIL_FOCUS,
              active ? 'before:absolute before:left-0 before:h-5 before:w-1 before:rounded-full before:bg-rail-marker bg-rail-active font-semibold text-rail-active-foreground shadow-elev-1' : 'text-rail-muted hover:bg-rail-hover hover:text-rail-foreground'
            )}
          >
            <PortalIcon name={item.icon} inheritColor />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function RailAccount({ user, role, onLogout, showIdentity = false }: Readonly<{ user: { email: string }; role?: Role; onLogout: () => void; showIdentity?: boolean }>) {
  return (
    <div className="border-t border-rail-border pt-4">
      {showIdentity && (
        <>
          <p className="truncate text-sm font-medium text-rail-foreground" title={user.email}>{user.email}</p>
          <p className="text-sm text-rail-muted">{role ? ROLE_LABEL[role] : ''}</p>
        </>
      )}
      <button
        type="button"
        onClick={onLogout}
        className={cn(
          showIdentity && 'mt-3',
          'flex h-10 w-full items-center gap-3 rounded-md px-3 text-sm text-rail-muted transition-colors duration-fast hover:bg-rail-hover hover:text-rail-foreground max-lg:min-h-11',
          RAIL_FOCUS
        )}
      >
        <LogOut className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
        Sign out
      </button>
    </div>
  );
}

/**
 * Application frame: a full-height navigation rail, a thin context bar and a fluid content area.
 * Below 1024px the rail becomes an off-canvas drawer.
 */
export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<{ id: string; email: string; role: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [projectStatus, setProjectStatus] = useState<string | null>(null);
  const bare = BARE_PATHS.has(pathname);

  // /api/me carries the student's project status, which gates Progress and Field visits. It is re-read on every
  // navigation (getMe caches for ME_TTL_MS, so this is cheap) so a status changed elsewhere shows up, and at once on
  // ME_CHANGED_EVENT.
  useEffect(() => {
    if (bare) return;
    let cancelled = false;
    let seq = 0;
    const load = () => {
      // Only the latest load writes state: an older answer that settles last must not win.
      const mine = ++seq;
      const current = () => !cancelled && mine === seq;
      api
        .getMe()
        .then(({ user }) => {
          if (!current()) return;
          checkOfflineOwner(user);
          setUser(user);
          setProjectStatus(user.projectStatus ?? null);
        })
        .catch((err: unknown) => {
          // A network blip keeps the last known user; only an ended session clears it.
          if (current() && err instanceof ApiError && err.status === 401) {
            clearOfflineAccess();
            setUser(null);
          }
        });
    };
    load();
    window.addEventListener(ME_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(ME_CHANGED_EVENT, load);
    };
  }, [bare, pathname]);

  useEffect(() => setMenuOpen(false), [pathname]);

  const handleLogout = async () => {
    clearOfflineAccess();
    try {
      await api.logout();
    } finally {
      setUser(null);
      setMenuOpen(false);
      router.push('/login');
    }
  };

  const skipLink = (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-md focus:bg-surface-raised focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-elev-2"
    >
      Skip to main content
    </a>
  );

  if (bare) {
    return (
      <div className="flex min-h-screen flex-col bg-background text-foreground">
        {skipLink}
        <main id="main" tabIndex={-1} className="w-full flex-grow p-4 focus:outline-none sm:p-6 lg:p-8">
          {children}
        </main>
      </div>
    );
  }

  const role = user?.role as Role | undefined;
  const railItems = visibleNav(role, projectStatus);
  const historyPath = role ? `/${role.toLowerCase()}/notifications` : '';
  const menuItems: NavItem[] = role ? [...railItems, { label: 'Notifications', icon: 'bell', href: historyPath, match: [historyPath] }] : [];
  const parent = pathname === '/admin/teams/new' ? undefined
    : railItems.find(item => item.label === 'Teams' && pathname.startsWith(item.href + '/'));
  const mobileItems = role === 'ADMIN' ? railItems.slice(0, 3) : railItems;
  const showMobileTabs = mobileItems.length > 1;

  return (
    <div className="min-h-screen bg-background text-foreground">
      {skipLink}

      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[232px] flex-col border-r border-rail-border bg-rail px-4 py-5 text-rail-foreground lg:flex">
        <Link href="/" aria-label="CHRIST University Service Learning, home" className={cn('mb-1 block rounded-md px-2', RAIL_FOCUS)}>
          <RailLogo className="w-36" />
        </Link>
        <p className="mb-5 mt-3 border-b border-rail-border px-2 pb-5 text-sm font-medium tracking-tight text-rail-muted">Service Learning</p>
        <div className="flex-1 overflow-y-auto">
          <RailNav items={menuItems} pathname={pathname} />
        </div>
        {user && <RailAccount user={user} role={role} onLogout={handleLogout} />}
      </aside>

      <div className="flex min-h-screen min-w-0 flex-col lg:pl-[232px]">
        <header className="relative z-30 flex min-h-16 items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3 lg:py-5 sm:px-6 lg:px-10">
          <div className="flex items-center gap-2 lg:hidden">
            <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
              <DialogPrimitive.Trigger asChild>
                <Button variant="ghost" size="icon" aria-label="Open menu">
                  <Menu className="h-5 w-5" aria-hidden="true" />
                </Button>
              </DialogPrimitive.Trigger>
              <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay" />
                <DialogPrimitive.Content
                  aria-describedby={undefined}
                  className="fixed inset-y-0 left-0 z-50 flex w-[280px] max-w-[85vw] flex-col border-r border-rail-border bg-rail px-4 py-5 text-rail-foreground focus:outline-none"
                >
                  <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
                  <div className="mb-6 flex items-start justify-between">
                    <RailLogo className="w-28" />
                    <DialogPrimitive.Close
                      aria-label="Close menu"
                      className={cn('flex h-11 w-11 items-center justify-center rounded-md text-rail-muted hover:bg-rail-hover hover:text-rail-foreground', RAIL_FOCUS)}
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </DialogPrimitive.Close>
                  </div>
                  <div className="flex-1 overflow-y-auto">
                    <RailNav items={menuItems} pathname={pathname} onNavigate={() => setMenuOpen(false)} />
                  </div>
                  {user && <RailAccount user={user} role={role} onLogout={handleLogout} showIdentity />}
                </DialogPrimitive.Content>
              </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
            {/* Product name, not the page name: the page's own h1 sits right below and would repeat it. */}
            <span className="font-display text-base font-semibold">Service Learning</span>
          </div>

          <div ref={setTitleSlot} className="hidden min-w-0 flex-1 lg:block" />

          <div className="ml-auto flex items-center gap-1 rounded-full bg-background py-1 pl-1 pr-1 sm:gap-2">
            <ThemeToggle />
            {user && role && <NotificationCenter role={role} />}
            {user && (
              <div className="ml-1 hidden items-center gap-3 border-l border-border pl-3 sm:flex">
                <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold uppercase text-primary-foreground">
                  {user.email.charAt(0)}
                </span>
                <div className="hidden pr-3 leading-tight md:block">
                  <p className="max-w-[14rem] truncate text-sm font-medium">{user.email}</p>
                  <p className="text-caption text-foreground-muted">{role ? ROLE_LABEL[role] : ''}</p>
                </div>
              </div>
            )}
          </div>
        </header>

        <main id="main" tabIndex={-1} className={cn('w-full min-w-0 flex-grow p-4 focus:outline-none sm:p-6 lg:px-10 lg:pb-9 lg:pt-6', showMobileTabs && 'max-lg:pb-[calc(4.5rem+env(safe-area-inset-bottom))]')}>
          <PageTitleSlotContext.Provider value={titleSlot}>
            {user?.role === 'STUDENT' && <StudentSync key={user.id} userId={user.id} />}
            {parent && (
              <Link href={parent.href} className="mb-3 inline-flex min-h-11 items-center gap-2 font-medium text-primary-text hover:underline">
                <ArrowLeft size={16} aria-hidden="true" /> Back to {parent.label.toLowerCase()}
              </Link>
            )}
            {children}
          </PageTitleSlotContext.Provider>
        </main>
        {showMobileTabs && (
          <nav aria-label="Quick navigation" className="fixed inset-x-0 bottom-0 z-30 flex gap-1 border-t border-border bg-surface px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:hidden">
            {mobileItems.map((item) => {
              const { href, label, icon } = item;
              const active = isActive(item, pathname);
              return (
                <Link key={href} href={href} aria-current={active ? 'page' : undefined}
                  className={cn('flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1 text-center text-caption font-medium', active ? 'bg-selected text-primary-text' : 'text-foreground-muted hover:bg-hover')}>
                  <PortalIcon name={icon} inheritColor />{label === 'Team requests' ? 'Requests' : label}
                </Link>
              );
            })}
            {role === 'ADMIN' && (
              <button onClick={() => setMenuOpen(true)} aria-haspopup="dialog"
                className={cn('flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-caption font-medium',
                  !mobileItems.some(item => isActive(item, pathname)) ? 'bg-selected text-primary-text' : 'text-foreground-muted')}>
                <Menu size={18} aria-hidden="true" /> More
              </button>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}
