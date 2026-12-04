"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError, type FieldVisit, type TeamDetail } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Section } from '@/components/layout/section';
import { formatDateTimeLocal } from '@/lib/datetime';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { CommunityCard } from '@/components/field-work/community-card';
import { VisitForm } from '@/components/field-work/visit-form';
import { EvidenceUploadForm } from '@/components/field-work/evidence-upload-form';

export default function StudentVisitsPage() {
  const [team, setTeam] = useState<TeamDetail | null>(null);
  const [visits, setVisits] = useState<FieldVisit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [savedVisitId, setSavedVisitId] = useState<string | null>(null);
  const [evidenceNotice, setEvidenceNotice] = useState('');
  const savedHeading = useRef<HTMLHeadingElement>(null);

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
  useEffect(() => { if (savedVisitId) savedHeading.current?.focus(); }, [savedVisitId]);

  if (loading) return <LoadingState message="Loading field visits..." />;
  if (error) return <ErrorState message={error} onRetry={() => { setLoading(true); load(); }} />;
  if (!team) {
    return (
      <div className="space-y-6">
        <PageHeader title="Field visits" />
        <EmptyState title="No team yet" description="You have not been assigned to a team, so there is nothing to record yet. Ask your coordinator to add you to one." />
      </div>
    );
  }

  const project = team.project;
  if (!project) {
    return (
      <div className="space-y-6">
        <PageHeader title="Field visits" />
        <EmptyState
          title="Propose a project first"
          description="Field visits belong to your team's project."
          action={<Link href="/student/dashboard" className="text-sm font-medium text-primary underline-offset-2 hover:underline">Go to the dashboard</Link>}
        />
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
    <div className="space-y-2">
      <PageHeader title="Field visits" description={`Project: ${project.title}`}>
        <StatusBadge status={project.status} />
      </PageHeader>

      <div className="grid grid-cols-1 gap-x-12 2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div>
          <CommunityCard projectId={project.id} community={team.community} canEdit={flags.canEditCommunity} onSaved={load} />
        </div>

        <div>
          <Section title="Record a visit" description="Date, purpose and evidence">
            {flags.canRecordVisits ? (
              savedVisitId ? (
                <div className="space-y-4">
                  <h3 ref={savedHeading} tabIndex={-1} className="break-words text-h3">Visit saved. Attach a photo or document</h3>
                  <EvidenceUploadForm
                    visitId={savedVisitId}
                    onAddLater={() => setSavedVisitId(null)}
                    onUploaded={(evidence) => {
                      setVisits((current) => current.map((visit) =>
                        visit.id === savedVisitId ? { ...visit, evidence: [...visit.evidence, evidence] } : visit
                      ));
                      setEvidenceNotice(`Attached ${evidence.fileName}`);
                    }}
                  />
                </div>
              ) : recording || visits.length === 0 ? (
                <VisitForm
                  submitLabel="Record visit"
                  onSubmit={async (body) => {
                    const { visit } = await api.createFieldVisit(project.id, body);
                    setVisits((current) => [{ ...visit, evidence: [], createdByName: null }, ...current]
                      .sort((a, b) => Date.parse(b.visitedAt) - Date.parse(a.visitedAt)));
                    setRecording(false);
                    setEvidenceNotice('');
                    setSavedVisitId(visit.id);
                  }}
                  onCancel={visits.length > 0 ? () => setRecording(false) : undefined}
                />
              ) : (
                <Button type="button" variant="outline" onClick={() => setRecording(true)}>Record another visit</Button>
              )
            ) : (
              <p className="max-w-prose text-sm text-foreground-muted" role="status">{blocked}</p>
            )}
            {flags.canRecordVisits && <p aria-live="polite" className={evidenceNotice ? 'mt-3 break-words text-sm text-foreground' : 'sr-only'}>{evidenceNotice}</p>}
          </Section>

          <Section title="Visit history" description={`${visits.length} visit${visits.length === 1 ? '' : 's'} recorded, newest first`}>
            {visits.length === 0 ? (
              <EmptyState title="No visits yet" description="Visits you record will appear here." />
            ) : (
              <ul className="divide-y divide-border border-y border-border">
                {visits.map((v) => (
                  <li key={v.id}>
                    <Link href={`/student/visits/${v.id}`} className="group block py-4 hover:bg-hover" data-testid="visit-card">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                        <span className="text-sm font-semibold text-foreground group-hover:underline">{v.title}</span>
                        <span className="text-caption text-foreground-muted">{formatDateTimeLocal(v.visitedAt)}{v.createdByName ? `, recorded by ${v.createdByName}` : ''}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 max-w-prose text-sm text-foreground">{v.purpose}</p>
                      <p className="mt-1 text-caption text-foreground-muted">{v.evidence.length} evidence file{v.evidence.length === 1 ? '' : 's'}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
