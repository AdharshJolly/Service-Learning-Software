"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { DateRangePicker, type DateRangeValue } from '@/components/ui/date-picker';
import { Users, BookOpen, Layers, Briefcase, Plus, ShieldCheck, CalendarPlus } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { StatCard } from '@/components/ui/stat-card';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatWeekLabel } from '@/lib/datetime';

export default function AdminDashboard() {
  const router = useRouter();
  const [data, setData] = useState<{ cycles: any[], teams: any[], students: any[], faculty: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const [creatingCycle, setCreatingCycle] = useState(false);
  const [cycleError, setCycleError] = useState<string | null>(null);
  const [creatingPeriod, setCreatingPeriod] = useState(false);
  const [periodMessage, setPeriodMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [cycleDates, setCycleDates] = useState<DateRangeValue>({ start: null, end: null });
  const [periodDates, setPeriodDates] = useState<DateRangeValue>({ start: null, end: null });

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [cycles, teams, students, faculty] = await Promise.all([
        api.getCycles(),
        api.getTeams(),
        api.getStudents(),
        api.getFaculty(),
      ]);

      setData({
        cycles: cycles.cycles,
        teams: teams.teams,
        students: students.students,
        faculty: faculty.faculty,
      });
    } catch (e: unknown) {
      if (e instanceof ApiError && e.status === 401) {
        router.push('/login');
      } else {
        setError('Failed to load dashboard data. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function handleCreateCycle(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setCycleError(null);
    const fd = new FormData(form);
    if (!fd.get('startDate') || !fd.get('endDate')) {
      setCycleError('Choose the cycle start and end dates.');
      return;
    }
    setCreatingCycle(true);
    try {
      await api.createCycle({
        name: fd.get('name') as string,
        academicYear: fd.get('academicYear') as string,
        department: fd.get('department') as string,
        startDate: new Date(fd.get('startDate') as string).toISOString(),
        endDate: new Date(fd.get('endDate') as string).toISOString(),
      });
      form.reset();
      setCycleDates({ start: null, end: null });
      await load();
    } catch (err: unknown) {
      setCycleError(err instanceof Error ? err.message : 'Could not create the cycle');
    } finally {
      setCreatingCycle(false);
    }
  }

  async function handleCreatePeriod(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setPeriodMessage(null);
    const fd = new FormData(form);
    if (!fd.get('startDate') || !fd.get('endDate')) {
      setPeriodMessage({ ok: false, text: 'Choose the period start and end dates.' });
      return;
    }
    setCreatingPeriod(true);
    try {
      const { period } = await api.createReportingPeriod({
        cycleId: fd.get('cycleId') as string,
        weekNumber: (fd.get('weekNumber') as string).trim(),
        startDate: new Date(fd.get('startDate') as string).toISOString(),
        endDate: new Date(fd.get('endDate') as string).toISOString(),
      });
      form.reset();
      setPeriodDates({ start: null, end: null });
      setPeriodMessage({ ok: true, text: `${formatWeekLabel(period.weekNumber)} is now open.` });
    } catch (err: unknown) {
      setPeriodMessage({ ok: false, text: err instanceof Error ? err.message : 'Could not open the reporting period' });
    } finally {
      setCreatingPeriod(false);
    }
  }

  if (loading && !data) return <LoadingState message="Loading administrator dashboard..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Coordinator Dashboard"
        description="Manage service learning cycles, teams, and institutional data."
      >
        <Badge variant="info"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Admin Access</Badge>
        <Button variant="outline" onClick={() => router.push('/admin/users')}>Manage Accounts</Button>
      </PageHeader>

      <section aria-label="Summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Cycles" value={(data?.cycles.length ?? 0).toString()} icon={Layers} />
        <StatCard title="Total Teams" value={data?.teams.length.toString() || '0'} icon={Users} />
        <StatCard title="Students Enrolled" value={data?.students.length.toString() || '0'} icon={BookOpen} />
        <StatCard title="Faculty Members" value={data?.faculty.length.toString() || '0'} icon={Briefcase} />
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section aria-labelledby="actions-heading" className="space-y-4">
          <SectionHeader id="actions-heading" title="Management Actions" description="Create new entities for the service learning platform" />

          <Card>
            <CardContent className="space-y-8 p-6">
              <div>
                <h3 className="mb-4 flex items-center text-h3 text-foreground">
                  <Plus className="mr-2 h-4 w-4 text-primary" aria-hidden="true" />
                  Create New Cycle
                </h3>
                <form onSubmit={handleCreateCycle} data-testid="cycle-form" className="space-y-5 rounded-lg border border-border bg-surface-sunken p-5">
                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                    <Field label="Cycle Name">
                      <Input name="name" placeholder="e.g. Fall 2026" required />
                    </Field>
                    <Field label="Academic Year">
                      <Input name="academicYear" placeholder="e.g. 2026-2027" required />
                    </Field>
                  </div>
                  <Field label="Department">
                    <Input name="department" placeholder="Department of Computer Science" required />
                  </Field>
                  <Field label="Cycle dates">
                    <DateRangePicker value={cycleDates} onChange={setCycleDates} startName="startDate" endName="endDate" placeholder="Select start and end dates" />
                  </Field>
                  {cycleError && <InlineAlert tone="danger">{cycleError}</InlineAlert>}
                  <Button type="submit" loading={creatingCycle} className="w-full">
                    {creatingCycle ? 'Creating...' : 'Create Cycle'}
                  </Button>
                </form>
              </div>

              <div>
                <h3 className="mb-4 flex items-center text-h3 text-foreground">
                  <CalendarPlus className="mr-2 h-4 w-4 text-primary" aria-hidden="true" />
                  Open Reporting Period
                </h3>
                <form onSubmit={handleCreatePeriod} data-testid="reporting-period-form" className="space-y-5 rounded-lg border border-border bg-surface-sunken p-5">
                  <p className="text-sm text-foreground-muted">Students can submit weekly progress only while a period is open for their cycle.</p>
                  <Field label="Cycle">
                    <Select name="cycleId" required defaultValue="">
                      <option value="" disabled>Select a cycle...</option>
                      {(data?.cycles ?? []).filter(c => c.status !== 'COMPLETED').map(c => (
                        <option key={c.id} value={c.id}>{c.name} ({c.academicYear})</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Week">
                    <Input name="weekNumber" placeholder="e.g. 1" required maxLength={50} />
                  </Field>
                  <Field label="Period dates">
                    <DateRangePicker value={periodDates} onChange={setPeriodDates} startName="startDate" endName="endDate" placeholder="Select start and end dates" />
                  </Field>
                  {periodMessage && (
                    <InlineAlert tone={periodMessage.ok ? 'success' : 'danger'}>{periodMessage.text}</InlineAlert>
                  )}
                  <Button type="submit" loading={creatingPeriod} className="w-full">
                    {creatingPeriod ? 'Opening...' : 'Open Period'}
                  </Button>
                </form>
              </div>

              <div>
                <h3 className="mb-4 flex items-center text-h3 text-foreground">
                  <Users className="mr-2 h-4 w-4 text-primary" aria-hidden="true" />
                  Team Roster Management
                </h3>
                <div className="space-y-4 rounded-lg border border-border bg-surface-sunken p-5">
                  <p className="text-sm text-foreground-muted">
                    Use the bulk assignment tool to create teams and assign students and faculty advisors from an Excel spreadsheet.
                  </p>
                  <Button onClick={() => router.push('/admin/teams/create')} className="w-full">
                    Open Mass Assignment Tool
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="recent-teams-heading" className="space-y-4">
          <SectionHeader id="recent-teams-heading" title="Recent Teams" description="Recently created service learning teams across all cycles" />

          <Card>
            <CardContent className="p-0">
              {data?.teams.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title="No Teams Found"
                  description="No teams have been created yet. Create a cycle and add teams to get started."
                  className="min-h-[400px] border-none"
                />
              ) : (
                <ul className="divide-y divide-border">
                  {data?.teams.map(t => {
                    const cycle = data.cycles.find(c => c.id === t.cycleId);
                    return (
                      <li key={t.id}>
                        <Link
                          href={`/admin/teams/${t.id}`}
                          className="flex items-center justify-between gap-4 p-5 transition-colors duration-fast hover:bg-hover"
                        >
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
    </div>
  );
}
