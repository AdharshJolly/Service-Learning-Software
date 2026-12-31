"use client";

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api, ApiError, type FieldVisit, type FieldVisitDetail } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Breadcrumbs } from '@/components/layout/breadcrumbs';
import { editVisit, onStudentSync, QUEUE_CHANGED, readPendingStudentVisits } from '@/lib/offline-student';
import { formatVisitTime } from '@/lib/datetime';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { StatusBadge } from '@/components/ui/status-badge';
import { VisitForm } from '@/components/field-work/visit-form';
import { EvidenceList } from '@/components/field-work/evidence-list';
import { EvidenceUploadForm } from '@/components/field-work/evidence-upload-form';

function QueuedUploads({ count }: Readonly<{ count: number }>) {
  if (count === 0) return null;
  const noun = count === 1 ? 'file is' : 'files are';
  return (
    <output data-testid="queued-uploads" className="block rounded-lg border border-dashed border-warning-border bg-warning-subtle p-3 text-sm text-warning-text">
      {count} {noun} saved on this device and not uploaded yet. {count === 1 ? 'It' : 'They'} will upload automatically when you are back online, and will appear in the list above once confirmed.
    </output>
  );
}

function VisitSummary({ visit }: Readonly<{ visit: FieldVisitDetail['visit'] }>) {
  const author = visit.createdByName ? ` by ${visit.createdByName}` : '';
  const edited = visit.updatedAt === visit.createdAt ? '' : `, last edited ${formatVisitTime(visit.updatedAt)}`;
  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-overline text-foreground-muted">Purpose</h3>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground">{visit.purpose}</p>
      </div>
      <div>
        <h3 className="text-overline text-foreground-muted">Notes / outcome</h3>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground">{visit.outcome || 'None recorded.'}</p>
      </div>
      <p className="text-caption text-foreground-muted">
        Recorded {formatVisitTime(visit.createdAt)}{author}
        {edited}
      </p>
    </div>
  );
}

export default function StudentVisitDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<FieldVisitDetail | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; denied: boolean } | null>(null);
  const [editing, setEditing] = useState(false);
  const [queuedPhotos, setQueuedPhotos] = useState(0);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [me, detail] = await Promise.all([api.getMe(), api.getFieldVisit(params.id)]);
      setProfileId(me.user.profile?.id ?? null);
      setData(detail);
    } catch (err) {
      // A 403 is deliberately the same for "not yours" and "does not exist": show one neutral message.
      const denied = err instanceof ApiError && (err.status === 403 || err.status === 404);
      setError({ message: denied ? 'This visit is not available to you.' : 'Failed to load the visit.', denied });
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => { load(); }, [load]);

  // Mutations patch local state from their own responses instead of refetching the whole visit.
  const patchVisit = (change: (v: FieldVisit) => FieldVisit) =>
    setData((d) => (d ? { ...d, visit: change(d.visit) } : d));

  useEffect(() => onStudentSync(result => {
    if (result.kind !== 'report' && result.id === params.id) void load();
  }), [load, params.id]);

  const loadedVisitId = data?.visit.id;
  const loadedVisit = data?.visit;
  const loadedProjectId = data?.project.id;
  useEffect(() => {
    if (!loadedVisit || !loadedProjectId) return;
    const refresh = () => {
      void readPendingStudentVisits(loadedProjectId, [loadedVisit]).catch(() => [])
        .then((items) => setQueuedPhotos(items.find((i) => i.id === loadedVisit.id)?.pendingPhotos ?? 0));
    };
    refresh();
    window.addEventListener(QUEUE_CHANGED, refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('focus', refresh); // another tab may have queued a file for this visit
    return () => {
      window.removeEventListener(QUEUE_CHANGED, refresh);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [loadedVisit, loadedProjectId]);
  useEffect(() => {
    const focusEvidence = () => {
      if (!loadedVisitId || window.location.hash !== '#evidence-heading') return;
      const evidence = document.getElementById('visit-evidence');
      evidence?.focus({ preventScroll: true });
      evidence?.scrollIntoView({ block: 'start' });
    };
    focusEvidence();
    window.addEventListener('hashchange', focusEvidence);
    return () => window.removeEventListener('hashchange', focusEvidence);
  }, [loadedVisitId]);

  if (loading) return <LoadingState message="Loading visit..." />;
  if (error || !data) {
    return <ErrorState title={error?.denied ? 'Visit not available' : undefined} message={error?.message ?? 'Failed to load the visit.'} onRetry={error?.denied ? () => router.push('/student/visits') : () => { setLoading(true); load(); }} />;
  }

  const { visit, project, community, canRecord } = data;
  const communitySuffix = community ? `, ${community.name}` : '';
  return (
    <div className="space-y-8">
      <Breadcrumbs items={[{ label: 'Dashboard', href: '/student/dashboard' }, { label: 'Field visits', href: '/student/visits' }, { label: visit.title }]} />
      <PageHeader title={visit.title} description={`${formatVisitTime(visit.visitedAt)}${communitySuffix}`}>
        <StatusBadge status={project.status} />
      </PageHeader>

      {!canRecord && (
        <output className="block rounded-lg border border-dashed border-border p-4 text-sm text-foreground-muted">
          This project is {project.status.replace('_', ' ').toLowerCase()}, so the visit and its evidence can no longer be changed.
        </output>
      )}

      <Card>
        <CardHeader className="flex-row items-center justify-between border-b border-border">
          <CardTitle as="h2">Visit details</CardTitle>
          {canRecord && !editing && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Edit</Button>}
        </CardHeader>
        <CardContent className="pt-5">
          {editing ? (
            <VisitForm initial={visit} submitLabel="Save changes" onCancel={() => setEditing(false)}
              onSubmit={async (body) => {
                const result = await editVisit(project.id, visit.id, body);
                if (!result) {
                  patchVisit(v => ({ ...v, ...body }));
                  setEditing(false);
                  return;
                }
                const { visit: saved } = result;
                // The PATCH returns the bare row: keep the author name and evidence already on screen.
                patchVisit((v) => ({ ...v, title: saved.title, purpose: saved.purpose, outcome: saved.outcome, visitedAt: saved.visitedAt, updatedAt: saved.updatedAt }));
                setEditing(false);
              }} />
          ) : (
            <VisitSummary visit={visit} />
          )}
        </CardContent>
      </Card>

      <section id="visit-evidence" tabIndex={-1} aria-labelledby="evidence-heading" className="scroll-mt-4 space-y-4">
        <SectionHeader id="evidence-heading" title="Evidence" description="Photos and documents supporting this visit." />
        <EvidenceList
          evidence={visit.evidence}
          canDelete={(e) => canRecord && e.uploadedById === profileId}
          onDelete={async (id) => {
            await api.deleteEvidence(id);
            patchVisit((v) => ({ ...v, evidence: v.evidence.filter((e) => e.id !== id) }));
          }}
        />
        <QueuedUploads count={queuedPhotos} />
        {canRecord && <EvidenceUploadForm visitId={visit.id} onUploaded={(e) => patchVisit((v) => ({ ...v, evidence: [...v.evidence, e] }))} />}
      </section>
    </div>
  );
}
