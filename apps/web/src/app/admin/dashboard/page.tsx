"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api, ApiError, type Cycle, type Team } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { InlineAlert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Users, BookOpen, Layers, Briefcase, ShieldCheck, UserCog, FileSpreadsheet } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { StatCard } from '@/components/ui/stat-card';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { CreateCycleDialog } from '@/components/admin/create-cycle-dialog';
import { OpenPeriodDialog } from '@/components/admin/open-period-dialog';

const RECENT_TEAMS = 8;

type DashboardData = { cycles: Cycle[]; teams: Team[]; students: number; faculty: number };

export default function AdminDashboard() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [cycles, teams, students, faculty] = await Promise.all([
        api.getCycles(), api.getTeams(), api.getStudents(), api.getFaculty(),
      ]);
      setData({
        cycles: cycles.cycles,
        teams: teams.teams,
        students: students.students.length,
        faculty: faculty.faculty.length,
      });
    } catch (e: unknown) {
      if (e instanceof ApiError && e.status === 401) router.push('/login');
      else setError('Failed to load dashboard data. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  if (loading && !data) return <LoadingState message="Loading administrator dashboard..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const cycles = data?.cycles ?? [];
  const teams = data?.teams ?? [];
  const teamCount = (cycleId: string) => teams.filter((t) => t.cycleId === cycleId).length;
  const cycleName = (cycleId: string) => cycles.find((c) => c.id === cycleId);

  return (
    <div className="space-y-8">
      <PageHeader title="Coordinator Dashboard" description="Overview of cycles, teams and enrolment.">
        <Badge variant="info"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Admin Access</Badge>
      </PageHeader>

      {notice && <InlineAlert tone="success">{notice}</InlineAlert>}

      <section aria-label="Summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Cycles" value={cycles.length.toString()} icon={Layers} />
        <StatCard title="Total Teams" value={teams.length.toString()} icon={Users} />
        <StatCard title="Students Enrolled" value={(data?.students ?? 0).toString()} icon={BookOpen} />
        <StatCard title="Faculty Members" value={(data?.faculty ?? 0).toString()} icon={Briefcase} />
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        <div className="space-y-8 lg:col-span-2">
          <section aria-labelledby="cycles-heading" className="space-y-4">
            <SectionHeader id="cycles-heading" title="Cycles" description="Create a cycle each term, then open a reporting period each week.">
              <CreateCycleDialog onCreated={load} />
              <OpenPeriodDialog cycles={cycles} onOpened={setNotice} />
            </SectionHeader>
            <Card>
              <CardContent className="p-0">
                {cycles.length === 0 ? (
                  <EmptyState icon={Layers} title="No cycles yet" description="Create your first cycle to start adding teams." className="min-h-[240px] border-none" />
                ) : (
                  <ul className="divide-y divide-border">
                    {cycles.map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-4 p-5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-foreground">{c.name}</p>
                          <p className="mt-1 text-caption text-foreground-muted">
                            {c.academicYear} · {c.department} · {teamCount(c.id)} {teamCount(c.id) === 1 ? 'team' : 'teams'}
                          </p>
                        </div>
                        <StatusBadge status={c.status} showIcon={false} />
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="recent-teams-heading" className="space-y-4">
            <SectionHeader id="recent-teams-heading" title="Recent Teams" description={`Latest ${Math.min(RECENT_TEAMS, teams.length)} of ${teams.length} teams across all cycles`} />
            <Card>
              <CardContent className="p-0">
                {teams.length === 0 ? (
                  <EmptyState icon={Users} title="No Teams Found" description="No teams have been created yet. Create a cycle and add teams to get started." className="min-h-[240px] border-none" />
                ) : (
                  <ul className="divide-y divide-border">
                    {teams.slice(0, RECENT_TEAMS).map((t) => {
                      const cycle = cycleName(t.cycleId);
                      return (
                        <li key={t.id}>
                          <Link href={`/admin/teams/${t.id}`} className="flex items-center justify-between gap-4 p-5 transition-colors duration-fast hover:bg-hover">
                            <div>
                              <p className="text-sm font-semibold text-foreground">{t.name}</p>
                              <p className="mt-1 text-caption text-foreground-muted">{cycle?.name || 'Unknown Cycle'}</p>
                            </div>
                            {/* A team has no status of its own; it follows its cycle (DRAFT / ACTIVE / COMPLETED). */}
                            {cycle && <StatusBadge status={cycle.status} showIcon={false} data-testid="team-cycle-status" />}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          </section>
        </div>

        <aside aria-labelledby="tools-heading" className="space-y-4">
          <SectionHeader id="tools-heading" title="Everyday tools" description="Where most admin work happens" />
          <Card>
            <CardContent className="space-y-6 p-5">
              <div className="space-y-3">
                <h3 className="flex items-center text-h3 text-foreground"><UserCog className="mr-2 h-4 w-4 text-primary" aria-hidden="true" />Accounts</h3>
                <p className="text-sm text-foreground-muted">Search, filter and deactivate or reactivate any user account.</p>
                <Button onClick={() => router.push('/admin/users')} className="w-full">Manage Accounts</Button>
              </div>
              <div className="space-y-3 border-t border-border pt-6">
                <h3 className="flex items-center text-h3 text-foreground"><FileSpreadsheet className="mr-2 h-4 w-4 text-primary" aria-hidden="true" />Team rosters</h3>
                <p className="text-sm text-foreground-muted">Create teams and assign students and faculty advisors from an Excel spreadsheet.</p>
                <Button variant="outline" onClick={() => router.push('/admin/teams/create')} className="w-full">Open Mass Assignment Tool</Button>
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
