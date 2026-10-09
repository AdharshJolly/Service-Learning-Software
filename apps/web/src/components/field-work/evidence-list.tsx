"use client";

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Download, Eye, FileText, Image as ImageIcon, MapPin, Trash2 } from 'lucide-react';
import { api, type EvidenceItem } from '@/lib/api';

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function EvidenceRow({ item, canDelete, onDelete }: { item: EvidenceItem; canDelete: boolean; onDelete?: (id: string) => Promise<void> }) {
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
    <li className="p-4 space-y-3" data-testid="evidence-item">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <Icon className="w-5 h-5 mt-0.5 text-muted-foreground shrink-0" />
          <div className="min-w-0">
            <p className="font-medium text-sm text-foreground break-all">{item.fileName}</p>
            <p className="text-xs text-muted-foreground">
              {item.type === 'PHOTO' ? 'Photo' : 'Document'} · {formatBytes(item.sizeBytes)} · uploaded {new Date(item.createdAt).toLocaleString()}
            </p>
            {item.caption && <p className="text-sm text-foreground/80 mt-1">{item.caption}</p>}
            {item.capturedAt && <p className="text-xs text-muted-foreground mt-1">Captured (as reported): {new Date(item.capturedAt).toLocaleString()}</p>}
            {item.latitude !== null && item.longitude !== null && (
              <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1 flex-wrap">
                <MapPin className="w-3 h-3" />
                Reported location: {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}
                <Badge variant="outline" className="text-[10px]">{item.locationSource === 'DEVICE' ? 'device-provided' : 'entered manually'} · not verified</Badge>
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {item.mimeType.startsWith('image/') && !previewUrl && (
            <Button size="sm" variant="outline" onClick={preview} disabled={busy}><Eye className="w-4 h-4 mr-1" />Preview</Button>
          )}
          <Button size="sm" variant="outline" onClick={download} disabled={busy}><Download className="w-4 h-4 mr-1" />Download</Button>
          {canDelete && onDelete && !confirming && (
            <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} disabled={busy} aria-label={`Delete ${item.fileName}`}>
              <Trash2 className="w-4 h-4" />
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
        <img src={previewUrl} alt={item.caption || item.fileName} className="max-h-72 rounded-md border border-border/60" />
      )}
      {error && <p role="alert" className="text-sm text-danger-text">{error}</p>}
    </li>
  );
}

export function EvidenceList({ evidence, canDelete, onDelete }: {
  evidence: EvidenceItem[];
  /** Decides per item whether to offer deletion (the API still enforces who may delete). */
  canDelete?: (item: EvidenceItem) => boolean;
  onDelete?: (id: string) => Promise<void>;
}) {
  if (evidence.length === 0) return <p className="text-sm text-muted-foreground">No evidence attached yet.</p>;
  return (
    <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
      {evidence.map((e) => <EvidenceRow key={e.id} item={e} canDelete={!!canDelete?.(e)} onDelete={onDelete} />)}
    </ul>
  );
}
