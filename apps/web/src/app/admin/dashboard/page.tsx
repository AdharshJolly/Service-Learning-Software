"use client";

import { PortalIcon } from '@/components/ui/portal-icon';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api, ApiError, type Cycle, type Team } from '@/lib/api';
import { buttonClasses } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/page-header';
import { Section } from '@/components/layout/section';
import { CalendarRange, Users, GraduationCap, UserCheck } from 'lucide-react';
import { StatGrid } from '@/components/data/stat-grid';
import { Card, CardContent } from '@/components/ui/card';
import { BarChart } from '@/components/ui/charts';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/data/table';
import { ErrorState } from '@/components/ui/states';
import { OverviewSkeleton } from '@/components/student/dashboard-skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { Badge } from '@/components/ui/badge';
import { CreateCycleDialog } from '@/components/admin/create-cycle-dialog';

const RECENT_TEAMS = 8;

type DashboardData = { cycles: Cycle[]; teams: Team[]; students: number; faculty: number; pendingRequests: number };

export default function AdminDashboard() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [cycles, teams, students, faculty, requests] = await Promise.all([
        api.getCycles(), api.getTeams(), api.getStudents(), api.getFaculty(),
        api.getTeamChangeRequests('PENDING').catch(() => null),
      ]);
      setData({
        cycles: cycles.cycles,
        teams: teams.teams,
        students: students.students.length,
        faculty: faculty.faculty.length,
        pendingRequests: requests?.pendingCount ?? 0,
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

  if (loading && !data) return <OverviewSkeleton label="Loading administrator dashboard..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const cycles = data?.cycles ?? [];
  const teams = data?.teams ?? [];
  const pendingRequests = data?.pendingRequests ?? 0;
  const teamCount = (cycleId: string) => teams.filter((t) => t.cycleId === cycleId).length;
  const currentCycle = cycles.find((c) => c.status === 'ACTIVE');
  const cycleOf = (cycleId: string) => cycles.find((c) => c.id === cycleId);

  return (
    <div className="space-y-8">
      <PageHeader title="Dashboard" description="Manage cycles, team assignments and accounts.">
        <Link href="/admin/team-requests" className={buttonClasses('outline')}><PortalIcon name="requests" />Review team requests{pendingRequests > 0 && <Badge variant="warning" data-testid="pending-requests-count">{pendingRequests} pending</Badge>}</Link>
        <Link href="/admin/teams/new" className={buttonClasses()}>Create team</Link>
      </PageHeader>

      <StatGrid
        label="Summary"
        items={[
          { href: '/admin/cycles', label: 'Cycles', value: cycles.length, icon: CalendarRange, tone: 'primary', hint: currentCycle ? `Current: ${currentCycle.name}` : 'None current' },
          { href: '/admin/teams', label: 'Teams', value: teams.length, icon: Users, tone: 'info', hint: 'Across all cycles' },
          { href: '/admin/users?role=STUDENT', label: 'Students', value: data?.students ?? 0, icon: GraduationCap, tone: 'success', hint: 'Enrolled accounts' },
          { href: '/admin/users?role=FACULTY', label: 'Faculty', value: data?.faculty ?? 0, icon: UserCheck, tone: 'warning', hint: 'Mentor accounts' },
        ]}
      />

      <div className="grid grid-cols-1 gap-8 2xl:grid-cols-2">
        <Section
          id="cycles" tabIndex={-1} icon="calendar" title="Cycles"
          description="Create a cycle each term. Weekly reports start on their own once a project is In progress."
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
          icon="teams" title="Recent teams"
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

      {cycles.length > 0 && (
        <Section icon="classes" title="Teams per cycle" description="How many teams each cycle holds">
          <Card className="shadow-none">
            <CardContent className="pt-5">
              <BarChart label="Teams per cycle" data={cycles.map((c) => ({ label: c.name, value: teamCount(c.id) }))} />
            </CardContent>
          </Card>
        </Section>
      )}

      <Section icon="settings" title="Everyday tools">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-border bg-surface p-4">
            <h3 className="text-sm font-semibold">Accounts</h3>
            <p className="mt-1 max-w-prose text-sm text-foreground-muted">Search, filter, deactivate or reactivate any user account.</p>
            <Link href="/admin/users" className={`${buttonClasses('outline')} mt-3`}><PortalIcon name="accounts" />Manage accounts</Link>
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
