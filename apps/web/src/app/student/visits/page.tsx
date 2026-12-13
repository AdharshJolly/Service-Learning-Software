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
import { OfflineStudentButton } from '@/components/field-work/offline-student-button';

/** Why visits cannot be recorded yet, or null when nothing is blocking (status is already past the flag check). */
function blockedReason(hasCommunity: boolean, status: string): string | null {
  if (!hasCommunity) return 'Register your community / NGO partner before recording visits.';
  if (status === 'IN_PROGRESS') return null;
  if (status === 'COMPLETED') return 'The project is completed, so its visit record is closed.';
  return `Visits can be recorded once faculty has started the project (it is currently ${status.replace('_', ' ').toLowerCase()}).`;
}

function VisitListItem({ visit: v }: Readonly<{ visit: FieldVisit }>) {
  return (
    <li>
      <Link href={`/student/visits/${v.id}`} className="group block py-4 hover:bg-hover" data-testid="visit-card">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span className="text-sm font-semibold text-foreground group-hover:underline">{v.title}</span>
          <span className="text-caption text-foreground-muted">{formatDateTimeLocal(v.visitedAt)}{v.createdByName ? `, recorded by ${v.createdByName}` : ''}</span>
        </div>
        <p className="mt-1 line-clamp-2 max-w-prose text-sm text-foreground">{v.purpose}</p>
        <p className="mt-1 text-caption text-foreground-muted">{v.evidence.length} evidence file{v.evidence.length === 1 ? '' : 's'}</p>
      </Link>
    </li>
  );
}

const loadErrorMessage = (err: unknown) => (err instanceof ApiError ? err.message : 'Failed to load field visits.');

type Evidence = FieldVisit['evidence'][number];

const withEvidence = (list: FieldVisit[], visitId: string, evidence: Evidence) =>
  list.map((visit) => (visit.id === visitId ? { ...visit, evidence: [...visit.evidence, evidence] } : visit));

async function fetchTeamAndVisits(): Promise<{ team: TeamDetail | null; visits: FieldVisit[] }> {
  // /me (cached per session) carries the team id, so no /api/teams lookup is needed.
  const { user } = await api.getMe();
  if (!user.teamId) return { team: null, visits: [] };
  const detail = await api.getTeam(user.teamId);
  const visits = detail.project ? (await api.getFieldVisits(detail.project.id)).visits : [];
  return { team: detail, visits };
}

function VisitsEmpty({ title, description, action }: Readonly<{ title: string; description: string; action?: React.ReactNode }>) {
  return (
    <div className="space-y-6">
      <PageHeader title="Field visits" />
      <EmptyState title={title} description={description} action={action} />
    </div>
  );
}

const visitCountLabel = (count: number) => `${count} visit${count === 1 ? '' : 's'}`;

function EvidenceNotice({ text }: Readonly<{ text: string }>) {
  return <p aria-live="polite" className={text ? 'mt-3 break-words text-sm text-foreground' : 'sr-only'}>{text}</p>;
}

function VisitHistory({ visits }: Readonly<{ visits: FieldVisit[] }>) {
  if (visits.length === 0) return <EmptyState title="No visits yet" description="Visits you record will appear here." />;
  return (
    <ul className="divide-y divide-border border-y border-border">
      {visits.map((v) => <VisitListItem key={v.id} visit={v} />)}
    </ul>
  );
}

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
      const result = await fetchTeamAndVisits();
      setTeam(result.team);
      setVisits(result.visits);
    } catch (err) {
      setError(loadErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (savedVisitId) savedHeading.current?.focus(); }, [savedVisitId]);

  if (loading) return <LoadingState message="Loading field visits..." />;
  if (error) return <ErrorState message={error} onRetry={() => { setLoading(true); load(); }} />;
  if (!team) return <VisitsEmpty title="No team yet" description="You have not been assigned to a team, so there is nothing to record yet. Ask your coordinator to add you to one." />;

  const project = team.project;
  if (!project) {
    return (
      <VisitsEmpty
        title="Propose a project first"
        description="Field visits belong to your team's project."
        action={<Link href="/student/dashboard" className="text-sm font-medium text-primary underline-offset-2 hover:underline">Go to the dashboard</Link>}
      />
    );
  }

  const flags = team.fieldWork ?? { canRecordVisits: false, canEditCommunity: false };
  const blocked = blockedReason(Boolean(team.community), project.status);

  let recordPanel: React.ReactNode;
  if (!flags.canRecordVisits) {
    recordPanel = <output className="block max-w-prose text-sm text-foreground-muted">{blocked}</output>;
  } else if (savedVisitId) {
    recordPanel = (
      <div className="space-y-4">
        <h3 ref={savedHeading} tabIndex={-1} className="break-words text-h3">Visit saved. Attach a photo or document</h3>
        <EvidenceUploadForm
          visitId={savedVisitId}
          onAddLater={() => setSavedVisitId(null)}
          onUploaded={(evidence) => {
            setVisits((current) => withEvidence(current, savedVisitId, evidence));

            setEvidenceNotice(`Attached ${evidence.fileName}`);
          }}
        />
      </div>
    );
  } else if (recording || visits.length === 0) {
    recordPanel = (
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
    );
  } else {
    recordPanel = <Button type="button" variant="outline" onClick={() => setRecording(true)}>Record another visit</Button>;
  }

  return (
    <div className="space-y-2">
      <PageHeader title="Field visits" description={`Project: ${project.title}`}>
        <OfflineStudentButton />
        <StatusBadge status={project.status} />
      </PageHeader>

      <div className="grid grid-cols-1 items-start gap-x-12 gap-y-10 2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div>
          <CommunityCard projectId={project.id} community={team.community} canEdit={flags.canEditCommunity} onSaved={load} />
        </div>

        <div className="space-y-10">
          <Section title="Record a visit" description="Date, purpose and evidence">
            {recordPanel}
            {flags.canRecordVisits && <EvidenceNotice text={evidenceNotice} />}
          </Section>

          <Section title="Visit history" description={`${visitCountLabel(visits.length)} recorded, newest first`}>
            <VisitHistory visits={visits} />

          </Section>
        </div>
      </div>
    </div>
  );
}
