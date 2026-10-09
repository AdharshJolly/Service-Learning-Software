"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError, type FieldVisit, type TeamDetail } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Breadcrumbs } from '@/components/layout/breadcrumbs';
import { formatDateTimeLocal } from '@/lib/datetime';
import { ChevronRight, MapPinned, Paperclip } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { CommunityCard } from '@/components/field-work/community-card';
import { VisitForm } from '@/components/field-work/visit-form';

export default function StudentVisitsPage() {
  const [team, setTeam] = useState<TeamDetail | null>(null);
  const [visits, setVisits] = useState<FieldVisit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const { teams } = await api.getTeams();
      if (!teams[0]) { setTeam(null); return; }
      const detail = await api.getTeam(teams[0].id);
      setTeam(detail);
      setVisits(detail.project ? (await api.getFieldVisits(detail.project.id)).visits : []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load field visits.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading) return <LoadingState message="Loading field visits..." />;
  if (error) return <ErrorState message={error} onRetry={() => { setLoading(true); load(); }} />;
  if (!team) {
    return (
      <div className="space-y-6">
        <PageHeader title="Field Visits" description="Record visits to your community partner and attach evidence." />
        <EmptyState icon={MapPinned} title="No team yet" description="You have not been assigned to a team, so there is nothing to record yet." />
      </div>
    );
  }

  const project = team.project;
  if (!project) {
    return (
      <div className="space-y-6">
        <PageHeader title="Field Visits" description="Record visits to your community partner and attach evidence." />
        <EmptyState icon={MapPinned} title="Propose a project first" description="Field visits belong to your team's project. Propose a project from the dashboard." />
      </div>
    );
  }

  const flags = team.fieldWork ?? { canRecordVisits: false, canEditCommunity: false };
  let blocked: string | null = null;
  if (!flags.canRecordVisits) {
    if (!team.community) blocked = 'Register your community / NGO partner before recording visits.';
    else if (project.status !== 'IN_PROGRESS') {
      blocked = project.status === 'COMPLETED'
        ? 'The project is completed, so its visit record is closed.'
        : `Visits can be recorded once faculty has started the project (it is currently ${project.status.replace('_', ' ').toLowerCase()}).`;
    }
  }

  return (
    <div className="space-y-8">
      <Breadcrumbs items={[{ label: 'Dashboard', href: '/student/dashboard' }, { label: 'Field visits' }]} />
      <PageHeader title="Field Visits" description={`Project: ${project.title}`}>
        <StatusBadge status={project.status} />
      </PageHeader>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="space-y-8 lg:col-span-1">
          <CommunityCard projectId={project.id} community={team.community} canEdit={flags.canEditCommunity} onSaved={load} />
        </div>

        <div className="space-y-8 lg:col-span-2">
          <section aria-labelledby="record-heading">
            <SectionHeader title="Record a visit" id="record-heading" />
            {flags.canRecordVisits ? (
              recording || visits.length === 0 ? (
                <Card>
                  <CardContent className="pt-5">
                    <VisitForm
                      submitLabel="Record visit"
                      onSubmit={async (body) => { await api.createFieldVisit(project.id, body); setRecording(false); await load(); }}
                      onCancel={visits.length > 0 ? () => setRecording(false) : undefined}
                    />
                  </CardContent>
                </Card>
              ) : (
                <Button type="button" variant="outline" onClick={() => setRecording(true)}>Record another visit</Button>
              )
            ) : (
              <Card className="border-dashed"><CardContent className="pt-5 text-sm text-foreground-muted" role="status">{blocked}</CardContent></Card>
            )}
          </section>

          <section aria-labelledby="history-heading">
            <SectionHeader id="history-heading" title="Visit history" description={`${visits.length} visit${visits.length === 1 ? '' : 's'} recorded`} />
            {visits.length === 0 ? (
              <EmptyState icon={MapPinned} title="No visits yet" description="Visits you record will appear here, newest first." />
            ) : (
              <ul className="space-y-3">
                {visits.map((v) => (
                  <li key={v.id}>
                    <Link href={`/student/visits/${v.id}`} className="group block rounded-lg" data-testid="visit-card">
                      <Card className="transition-colors duration-fast group-hover:bg-hover">
                        <CardHeader className="pb-2">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <CardTitle as="h3">{v.title}</CardTitle>
                              <CardDescription>{formatDateTimeLocal(v.visitedAt)}{v.createdByName ? ` · recorded by ${v.createdByName}` : ''}</CardDescription>
                            </div>
                            <ChevronRight className="h-5 w-5 shrink-0 text-foreground-muted" aria-hidden="true" />
                          </div>
                        </CardHeader>
                        <CardContent>
                          <p className="line-clamp-2 text-sm text-foreground">{v.purpose}</p>
                          <Badge variant="outline" className="mt-3"><Paperclip className="mr-1 h-3 w-3" aria-hidden="true" />{v.evidence.length} evidence file{v.evidence.length === 1 ? '' : 's'}</Badge>
                        </CardContent>
                      </Card>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
