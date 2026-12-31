"use client";

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { ClipboardCheck, Users, FileText } from 'lucide-react';
import { api } from '@/lib/api';
import { dashboardFor } from '@/lib/routes';
import { ThemeToggle } from '@/components/theme-toggle';
import { buttonClasses } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const POINTS = [
  { icon: Users, title: 'Form teams', body: 'Students are placed in teams and matched with a faculty mentor.' },
  { icon: ClipboardCheck, title: 'Get projects approved', body: 'Propose a project, track reviews and respond to feedback in one place.' },
  { icon: FileText, title: 'Record visits and report', body: 'Record field visits, track progress and submit the final report.' },
];

/**
 * Public landing page. Signed-in users are sent to their dashboard; everyone else sees the hero.
 * To use a campus photo, set it as a background image on the hero section (the gradient is the fallback).
 */
export default function Home() {
  const router = useRouter();

  useEffect(() => {
    api.getMe().then(({ user }) => router.replace(dashboardFor(user.role))).catch(() => undefined);
  }, [router]);

  return (
    <div className="-m-4 flex min-h-screen flex-col sm:-m-6 lg:-m-8">
      <section className="relative flex flex-1 flex-col overflow-hidden bg-[linear-gradient(135deg,hsl(222_62%_14%),hsl(217_70%_30%)_60%,hsl(222_62%_20%))] text-white">
        <header className="flex items-center justify-between px-6 py-5 lg:px-12">
          <Image src="/images/christ-logo-white.png" alt="CHRIST (Deemed to be University)" width={300} height={100} priority className="h-auto w-40" />
          <ThemeToggle className="text-white hover:bg-white/10 hover:text-white" />
        </header>

        <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-6 py-16 lg:px-12">
          <span aria-hidden="true" className="mb-8 block h-1 w-14 rounded-full bg-[hsl(42_92%_52%)]" />
          <h1 className="max-w-3xl font-display text-5xl font-semibold leading-[1.08] tracking-tight sm:text-6xl">
            Service Learning Portal
          </h1>
          <p className="mt-6 max-w-xl text-lg text-white/80">
            Teams, projects, field visits and reports for CHRIST University service learning, from first proposal to final submission.
          </p>
          <div className="mt-10 flex flex-wrap gap-3">
            <Link href="/login" className={cn(buttonClasses('primary', 'lg'), 'bg-[hsl(42_92%_52%)] text-[hsl(222_62%_14%)] hover:bg-[hsl(42_92%_60%)]')}>
              Log in
            </Link>
            <a href="#about" className={cn(buttonClasses('outline', 'lg'), 'border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white')}>
              Learn more
            </a>
          </div>
        </div>
      </section>

      <section id="about" aria-labelledby="about-heading" className="bg-background px-6 py-16 lg:px-12">
        <div className="mx-auto max-w-6xl">
          <h2 id="about-heading" className="font-display text-3xl font-semibold tracking-tight">How it works</h2>
          <ul className="mt-8 grid gap-4 md:grid-cols-3">
            {POINTS.map(({ icon: Icon, title, body }) => (
              <li key={title} className="rounded-xl border border-border bg-surface p-6 shadow-elev-1">
                <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary-text">
                  <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <h3 className="text-h3">{title}</h3>
                <p className="mt-2 text-foreground-muted">{body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
