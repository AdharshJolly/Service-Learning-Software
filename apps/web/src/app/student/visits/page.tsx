"use client";

import { PortalIcon } from '@/components/ui/portal-icon';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError, type FieldVisit, type TeamDetail } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Section } from '@/components/layout/section';
import { formatVisitTime } from '@/lib/datetime';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { CommunityCard } from '@/components/field-work/community-card';
import { VisitForm } from '@/components/field-work/visit-form';
import { EvidenceUploadForm } from '@/components/field-work/evidence-upload-form';
import { onStudentSync, QUEUE_CHANGED, recordVisit, readPendingStudentVisits, type PendingStudentVisit } from '@/lib/offline-student';
import { Badge } from '@/components/ui/badge';

/** Why visits cannot be recorded yet, or null when nothing is blocking (status is already past the flag check). */
function blockedReason(hasCommunity: boolean, status: string): string | null {
  if (!hasCommunity) return 'Register your community / NGO partner before recording visits.';
  if (status === 'IN_PROGRESS') return null;
  if (status === 'COMPLETED') return 'The project is completed, so its visit record is closed.';
  return `Visits can be recorded once faculty has started the project (it is currently ${status.replace('_', ' ').toLowerCase()}).`;
}

function VisitListItem({ visit: v, pending }: Readonly<{ visit: FieldVisit; pending?: PendingStudentVisit }>) {
  return (
    <li>
      <Link href={`/student/visits/${v.id}`} className="group block py-4 hover:bg-hover" data-testid="visit-card">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-sm font-semibold text-foreground group-hover:underline">{v.title}</span>
            <Badge variant={pending?.pendingPhotos ? 'warning' : 'success'}>{pending?.pendingPhotos ? 'Files waiting to sync' : 'Saved to team'}</Badge>
          </div>
          <span className="text-caption text-foreground-muted">{formatVisitTime(v.visitedAt)}{v.createdByName ? `, recorded by ${v.createdByName}` : ''}</span>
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

function VisitHistory({ visits, pending }: Readonly<{ visits: FieldVisit[]; pending: PendingStudentVisit[] }>) {
  if (visits.length === 0) return <EmptyState title="No visits yet" description="Visits you record will appear here." />;
  return (
    <ul className="divide-y divide-border border-y border-border">
      {visits.map((v) => <VisitListItem key={v.id} visit={v} pending={pending.find((item) => item.id === v.id)} />)}
    </ul>
  );
}

const fileWord = (n: number) => (n === 1 ? 'file' : 'files');

export default function StudentVisitsPage() {
  const [team, setTeam] = useState<TeamDetail | null>(null);
  const [visits, setVisits] = useState<FieldVisit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [savedVisitId, setSavedVisitId] = useState<string | null>(null);
  const [evidenceNotice, setEvidenceNotice] = useState('');
  const [pending, setPending] = useState<PendingStudentVisit[]>([]);
  const savedHeading = useRef<HTMLHeadingElement>(null);
  const projectId = team?.project?.id;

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
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    let sequence = 0;
    const refresh = () => {
      const current = ++sequence;
      void readPendingStudentVisits(projectId, visits).catch(() => []).then((items) => {
        if (active && current === sequence) setPending(items);
      });
    };
    const refreshAfterSync = (event: StorageEvent) => {
      refresh();
      if (event.key?.startsWith('sl-pending:') && !event.newValue && navigator.onLine) void load();
    };
    refresh();
    const unsubscribe = onStudentSync(result => {
      if (result.kind === 'report') return;
      refresh();
      void api.getFieldVisits(projectId).then(data => {
        if (active) setVisits(data.visits);
      }).catch(() => undefined);
    });
    window.addEventListener(QUEUE_CHANGED, refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refreshAfterSync);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener(QUEUE_CHANGED, refresh);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refreshAfterSync);
    };
  }, [load, projectId, visits]);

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
  const pendingForProject = pending.filter((item) => item.projectId === project.id);
  const savedVisitIds = new Set(visits.map((visit) => visit.id));

  let recordPanel: React.ReactNode;
  if (!flags.canRecordVisits) {
    recordPanel = <output className="block max-w-prose text-sm text-foreground-muted">{blocked}</output>;
  } else if (savedVisitId) {
    recordPanel = (
      <div className="space-y-4">
        <h3 ref={savedHeading} tabIndex={-1} className="break-words text-h3">{savedVisitIds.has(savedVisitId) ? 'Visit saved. Attach a photo or document' : 'Saved on this device. Attach a photo or document'}</h3>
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
          const { id, visit } = await recordVisit(project.id, body);
          if (visit) {
            setVisits((current) => [{ ...visit, evidence: [], createdByName: null }, ...current]
              .sort((a, b) => Date.parse(b.visitedAt) - Date.parse(a.visitedAt)));
          }
          setRecording(false);
          setEvidenceNotice('');
          setSavedVisitId(id);
        }}
        onCancel={visits.length > 0 ? () => setRecording(false) : undefined}
      />
    );
  } else {
    recordPanel = <Button type="button" variant="outline" onClick={() => setRecording(true)}><PortalIcon name="visits" />Record another visit</Button>;
  }

  return (
    <div className="space-y-2">
      <PageHeader title="Field visits" description={`Project: ${project.title}`}>
        <StatusBadge status={project.status} />
      </PageHeader>

      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-6">
          <Section icon="visits" title="Record a visit" description="Date, purpose and evidence">
            {recordPanel}
            {flags.canRecordVisits && <EvidenceNotice text={evidenceNotice} />}
          </Section>

          {pendingForProject.length > 0 && (
            <Section icon="requests" title="Waiting to sync" className="rounded-xl border border-warning-border bg-surface p-4">
              <ul className="divide-y divide-border">
                {pendingForProject.map((item) => (
                  <li key={item.id} className="space-y-1 py-2">
                    <p className="break-words font-medium">{item.title}</p>
                    <p className="text-caption text-foreground-muted">{savedVisitIds.has(item.id) ? 'Waiting for sync' : 'Saved on this device'}{item.pendingPhotos ? ` · ${item.pendingPhotos} ${fileWord(item.pendingPhotos)} waiting` : ''}</p>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section icon="calendar" title="Visit history" description={`${visitCountLabel(visits.length)} recorded, newest first`}>
            <VisitHistory visits={visits} pending={pendingForProject} />

          </Section>
        </div>
        <CommunityCard projectId={project.id} community={team.community} canEdit={flags.canEditCommunity} onSaved={load} />
      </div>
    </div>
  );
}
