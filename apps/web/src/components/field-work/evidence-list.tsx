"use client";

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Download, Eye, FileText, Image as ImageIcon, MapPin, Trash2 } from 'lucide-react';
import { api, type EvidenceItem } from '@/lib/api';
import { InlineAlert } from '@/components/ui/alert';
import { formatDateTimeLocal } from '@/lib/datetime';

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function EvidenceRow({ item, canDelete, onDelete }: Readonly<{ item: EvidenceItem; canDelete: boolean; onDelete?: (id: string) => Promise<void> }>) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Object URLs hold the downloaded bytes in memory: release on unmount / replacement.
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  const preview = () => run(async () => {
    const blob = await api.fetchEvidenceFile(item.id);
    setPreviewUrl(URL.createObjectURL(blob));
  });

  const download = () => run(async () => {
    const blob = await api.fetchEvidenceFile(item.id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = item.fileName;
    a.click();
    URL.revokeObjectURL(url);
  });

  const Icon = item.type === 'PHOTO' ? ImageIcon : FileText;
  return (
    <li className="space-y-3 p-4" data-testid="evidence-item">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <Icon className="mt-0.5 h-5 w-5 shrink-0 text-foreground-muted" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium text-sm text-foreground break-all">{item.fileName}</p>
            <p className="text-caption text-foreground-muted">
              {item.type === 'PHOTO' ? 'Photo' : 'Document'} · {formatBytes(item.sizeBytes)} · uploaded {formatDateTimeLocal(item.createdAt)}
            </p>
            {item.caption && <p className="mt-1 text-sm text-foreground">{item.caption}</p>}
            {item.capturedAt && <p className="mt-1 text-caption text-foreground-muted">Captured (as reported): {formatDateTimeLocal(item.capturedAt)}</p>}
            {item.latitude !== null && item.longitude !== null && (
              <p className="mt-1 flex flex-wrap items-center gap-1 text-caption text-foreground-muted">
                <MapPin className="h-3 w-3" aria-hidden="true" />
                Reported location: {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}
                <Badge variant="outline">{item.locationSource === 'DEVICE' ? 'device-provided' : 'entered manually'} · not verified</Badge>
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {item.mimeType.startsWith('image/') && !previewUrl && (
            <Button size="sm" variant="outline" onClick={preview} disabled={busy}><Eye className="h-4 w-4" aria-hidden="true" />Preview</Button>
          )}
          <Button size="sm" variant="outline" onClick={download} disabled={busy}><Download className="h-4 w-4" aria-hidden="true" />Download</Button>
          {canDelete && onDelete && !confirming && (
            <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} disabled={busy} aria-label={`Delete ${item.fileName}`}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
          {canDelete && onDelete && confirming && (
            <>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => run(() => onDelete(item.id))}>Confirm delete</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
            </>
          )}
        </div>
      </div>
      {previewUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={previewUrl} alt={item.caption || item.fileName} className="max-h-72 rounded-md border border-border" />
      )}
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
    </li>
  );
}

export function EvidenceList({ evidence, canDelete, onDelete }: Readonly<{
  evidence: EvidenceItem[];
  /** Decides per item whether to offer deletion (the API still enforces who may delete). */
  canDelete?: (item: EvidenceItem) => boolean;
  onDelete?: (id: string) => Promise<void>;
}>) {
  if (evidence.length === 0) return <p className="text-sm text-foreground-muted">No evidence attached yet.</p>;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
      {evidence.map((e) => <EvidenceRow key={e.id} item={e} canDelete={!!canDelete?.(e)} onDelete={onDelete} />)}
    </ul>
  );
}
