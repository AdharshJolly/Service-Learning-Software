"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api, ApiError, type Cycle, type Team } from '@/lib/api';
import { buttonClasses } from '@/components/ui/button';
import { InlineAlert } from '@/components/ui/alert';
import { PageHeader } from '@/components/layout/page-header';
import { formatDateOnly, formatWeekLabel } from '@/lib/datetime';
import { Badge } from '@/components/ui/badge';
import { Section } from '@/components/layout/section';
import { CalendarRange, Users, GraduationCap, UserCheck } from 'lucide-react';
import { StatGrid } from '@/components/data/stat-grid';
import { Card, CardContent } from '@/components/ui/card';
import { BarChart } from '@/components/ui/charts';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/data/table';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { CreateCycleDialog } from '@/components/admin/create-cycle-dialog';
import { OpenPeriodDialog } from '@/components/admin/open-period-dialog';

const RECENT_TEAMS = 8;

type DashboardData = { periods: Awaited<ReturnType<typeof api.getReportingPeriods>>['periods']; cycles: Cycle[]; teams: Team[]; students: number; faculty: number };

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
      const [cycles, teams, students, faculty, periods] = await Promise.all([
        api.getCycles(), api.getTeams(), api.getStudents(), api.getFaculty(), api.getReportingPeriods(),
      ]);
      setData({
        cycles: cycles.cycles,
        periods: periods.periods,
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
    void load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  if (loading && !data) return <LoadingState message="Loading administrator dashboard..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const cycles = data?.cycles ?? [];
  const teams = data?.teams ?? [];
  const teamCount = (cycleId: string) => teams.filter((t) => t.cycleId === cycleId).length;
  const openPeriods = (data?.periods ?? []).filter((period) => period.status === 'OPEN')
    .sort((a, b) => Date.parse(a.endDate) - Date.parse(b.endDate));
  const cycleOf = (cycleId: string) => cycles.find((c) => c.id === cycleId);

  return (
    <div className="space-y-8">
      <PageHeader title="Dashboard" />

      {notice && <InlineAlert tone="success">{notice}</InlineAlert>}

      <Section
        title="Weekly reporting"
        description={`${openPeriods.length} ${openPeriods.length === 1 ? 'period' : 'periods'} open`}
        className="rounded-xl border border-primary/25 bg-primary/[0.06] p-4 sm:p-6"
        actions={<OpenPeriodDialog cycles={cycles} onOpened={(message) => { setNotice(message); void load(); }} />}
      >
        {openPeriods.length === 0 ? <p className="text-sm text-foreground-muted">No reporting periods are open.</p> : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
            {openPeriods.map((period) => {
              const overdue = Date.parse(period.endDate) < Date.now();
              return (
                <li key={period.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-3 text-sm sm:px-4">
                  <div className="min-w-0 break-words">
                    <p className="font-semibold">{formatWeekLabel(period.weekNumber)}</p>
                    <p className="text-foreground-muted">{cycleOf(period.cycleId)?.name ?? 'Cycle'}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-foreground-muted">Due <time dateTime={period.endDate}>{formatDateOnly(period.endDate)}</time></span>
                    <Badge variant={overdue ? 'warning' : 'info'}>{overdue ? 'Overdue, still open' : 'Open'}</Badge>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <div className="grid grid-cols-1 gap-6 2xl:grid-cols-2">
        <Section
          title="Cycles"
          description="Create a cycle each term, then open a reporting period each week."
          actions={<CreateCycleDialog onCreated={load} />}
        >
          {cycles.length === 0 ? (
            <EmptyState title="No cycles yet" description="Create a cycle to start adding teams." />
          ) : (
            <Table label="Cycles" dense>
              <TableHeader>
                <TableRow>
                  <TableHead>Cycle</TableHead>
                  <TableHead>Year</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead numeric>Teams</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cycles.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell>{c.academicYear}</TableCell>
                    <TableCell>{c.department}</TableCell>
                    <TableCell numeric>{teamCount(c.id)}</TableCell>
                    <TableCell><StatusBadge status={c.status} showIcon={false} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section
          title="Recent teams"
          description={`Latest ${Math.min(RECENT_TEAMS, teams.length)} of ${teams.length}`}
          actions={<Link href="/admin/teams" className={buttonClasses('outline', 'sm')}>All teams</Link>}
        >
          {teams.length === 0 ? (
            <EmptyState
              title="No teams yet"
              description="Create teams in bulk from a spreadsheet."
              action={<Link href="/admin/teams/create" className={buttonClasses()}>Create teams in bulk</Link>}
            />
          ) : (
            <Table label="Recent teams" dense>
              <TableHeader>
                <TableRow>
                  <TableHead>Team</TableHead>
                  <TableHead>Cycle</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {teams.slice(0, RECENT_TEAMS).map((t) => {
                  const cycle = cycleOf(t.cycleId);
                  return (
                    <TableRow key={t.id}>
                      <TableCell className="font-medium">
                        <Link href={`/admin/teams/${t.id}`} className="text-primary underline-offset-2 hover:underline">{t.name}</Link>
                      </TableCell>
                      <TableCell>{cycle?.name ?? 'Unknown cycle'}</TableCell>
                      {/* A team has no status of its own; it follows its cycle. */}
                      <TableCell>{cycle && <StatusBadge status={cycle.status} showIcon={false} data-testid="team-cycle-status" />}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>

      <StatGrid
        label="Summary"
        items={[
          { label: 'Cycles', value: cycles.length, icon: CalendarRange, hint: `${cycles.filter((c) => c.status === 'ACTIVE').length} active` },
          { label: 'Teams', value: teams.length, icon: Users, hint: 'Across all cycles' },
          { label: 'Students', value: data?.students ?? 0, icon: GraduationCap, hint: 'Enrolled accounts' },
          { label: 'Faculty', value: data?.faculty ?? 0, icon: UserCheck, hint: 'Mentor accounts' },
        ]}
      />

      {cycles.length > 0 && (
        <Section title="Teams per cycle" description="How many teams each cycle holds">
          <Card className="shadow-none">
            <CardContent className="pt-5">
              <BarChart label="Teams per cycle" data={cycles.map((c) => ({ label: c.name, value: teamCount(c.id) }))} />
            </CardContent>
          </Card>
        </Section>
      )}

      <Section title="Everyday tools">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-border bg-surface p-4">
            <h3 className="text-sm font-semibold">Accounts</h3>
            <p className="mt-1 max-w-prose text-sm text-foreground-muted">Search, filter, deactivate or reactivate any user account.</p>
            <Link href="/admin/users" className={`${buttonClasses('outline')} mt-3`}>Manage accounts</Link>
          </div>
          <div className="rounded-xl border border-border bg-surface p-4">
            <h3 className="text-sm font-semibold">Team rosters</h3>
            <p className="mt-1 max-w-prose text-sm text-foreground-muted">Create teams and assign students and faculty from a spreadsheet.</p>
            <Link href="/admin/teams/create" className={`${buttonClasses('outline')} mt-3`}>Create teams in bulk</Link>
          </div>
        </div>
      </Section>
    </div>
  );
}
