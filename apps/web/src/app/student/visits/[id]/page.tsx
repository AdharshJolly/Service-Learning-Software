"use client";

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, type FieldVisitDetail } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ArrowLeft } from 'lucide-react';
import { PageHeader, SectionHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { StatusBadge } from '@/components/ui/status-badge';
import { VisitForm } from '@/components/field-work/visit-form';
import { EvidenceList } from '@/components/field-work/evidence-list';
import { EvidenceUploadForm } from '@/components/field-work/evidence-upload-form';

export default function StudentVisitDetailPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [data, setData] = useState<FieldVisitDetail | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; denied: boolean } | null>(null);
  const [editing, setEditing] = useState(false);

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

  if (loading) return <LoadingState message="Loading visit..." />;
  if (error || !data) {
    return <ErrorState title={error?.denied ? 'Visit not available' : undefined} message={error?.message ?? 'Failed to load the visit.'} onRetry={error?.denied ? () => router.push('/student/visits') : () => { setLoading(true); load(); }} />;
  }

  const { visit, project, community, canRecord } = data;
  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/student/visits')} className="-ml-3 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" />Back to visits
        </Button>
      </div>
      <PageHeader title={visit.title} description={`${new Date(visit.visitedAt).toLocaleString()}${community ? ` · ${community.name}` : ''}`}>
        <StatusBadge status={project.status} />
      </PageHeader>

      {!canRecord && (
        <p role="status" className="text-sm text-muted-foreground rounded-lg border border-dashed border-border p-4">
          This project is {project.status.replace('_', ' ').toLowerCase()}, so the visit and its evidence can no longer be changed.
        </p>
      )}

      <Card className="border-border shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between bg-secondary/20 border-b border-border/50 pb-4">
          <CardTitle className="text-lg">Visit details</CardTitle>
          {canRecord && !editing && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Edit</Button>}
        </CardHeader>
        <CardContent className="pt-6">
          {editing ? (
            <VisitForm initial={visit} submitLabel="Save changes" onCancel={() => setEditing(false)}
              onSubmit={async (body) => { await api.updateFieldVisit(visit.id, body); setEditing(false); await load(); }} />
          ) : (
            <div className="space-y-5">
              <div>
                <Label className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Purpose</Label>
                <p className="mt-1 text-foreground/90 whitespace-pre-wrap leading-relaxed">{visit.purpose}</p>
              </div>
              <div>
                <Label className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Notes / outcome</Label>
                <p className="mt-1 text-foreground/90 whitespace-pre-wrap leading-relaxed">{visit.outcome || 'None recorded.'}</p>
              </div>
              <p className="text-xs text-muted-foreground">
                Recorded {new Date(visit.createdAt).toLocaleString()}{visit.createdByName ? ` by ${visit.createdByName}` : ''}
                {visit.updatedAt !== visit.createdAt ? ` · last edited ${new Date(visit.updatedAt).toLocaleString()}` : ''}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-4">
        <SectionHeader title="Evidence" description="Photos and documents supporting this visit." />
        <EvidenceList
          evidence={visit.evidence}
          canDelete={(e) => canRecord && e.uploadedById === profileId}
          onDelete={async (id) => { await api.deleteEvidence(id); await load(); }}
        />
        {canRecord && <EvidenceUploadForm visitId={visit.id} onUploaded={load} />}
      </div>
    </div>
  );
}
