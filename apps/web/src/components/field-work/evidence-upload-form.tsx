"use client";

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MapPin } from 'lucide-react';
import { EVIDENCE_ALLOWED_MIME_TYPES, EVIDENCE_MAX_BYTES } from '@/lib/api/limits';
import { api, type LocationSource } from '@/lib/api';

/**
 * Evidence upload. The client-side checks are a convenience for fast feedback only: the API validates the
 * file's real content, size, ownership and project state again. Location is optional and unverified —
 * browser geolocation is a convenience that pre-fills the fields, never proof the team was there.
 */
export function EvidenceUploadForm({ visitId, onUploaded }: { visitId: string; onUploaded: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [source, setSource] = useState<LocationSource>('MANUAL');
  const [locating, setLocating] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  function useDeviceLocation() {
    if (!navigator.geolocation) {
      setError('Your browser does not support location lookup. You can type coordinates instead.');
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setSource('DEVICE');
        setLocating(false);
      },
      () => {
        setError('Could not get your location. You can type coordinates instead, or leave them empty.');
        setLocating(false);
      },
      { timeout: 10_000 },
    );
  }

  async function handle(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const file = fd.get('file');
    if (!(file instanceof File) || file.size === 0) { setError('Choose a file to upload.'); return; }
    if (file.size > EVIDENCE_MAX_BYTES) { setError(`File is larger than ${EVIDENCE_MAX_BYTES / 1024 / 1024} MB.`); return; }
    if (!(EVIDENCE_ALLOWED_MIME_TYPES as readonly string[]).includes(file.type)) { setError('Only JPEG, PNG, WebP or PDF files are accepted.'); return; }
    const hasCoords = lat.trim() !== '' || lng.trim() !== '';
    const captured = String(fd.get('capturedAt') ?? '');

    setBusy(true);
    setError(null);
    try {
      await api.uploadEvidence(visitId, file, {
        caption: String(fd.get('caption') ?? '').trim() || undefined,
        capturedAt: captured ? new Date(captured).toISOString() : undefined,
        ...(hasCoords ? { latitude: Number(lat), longitude: Number(lng), locationSource: source } : {}),
      });
      formRef.current?.reset();
      setLat(''); setLng(''); setSource('MANUAL');
      await onUploaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={handle} className="space-y-4 rounded-lg border border-border/60 bg-secondary/10 p-4" aria-label="Attach evidence">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="evidence-file">File (JPEG, PNG, WebP or PDF, up to {EVIDENCE_MAX_BYTES / 1024 / 1024} MB)</Label>
          <Input id="evidence-file" name="file" type="file" required accept={EVIDENCE_ALLOWED_MIME_TYPES.join(',')} disabled={busy} className="bg-background" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="evidence-caption">Caption (optional)</Label>
          <Input id="evidence-caption" name="caption" maxLength={1000} disabled={busy} placeholder="What does this show?" className="bg-background" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="evidence-captured">Captured at (optional)</Label>
          <Input id="evidence-captured" name="capturedAt" type="datetime-local" disabled={busy} className="bg-background" />
        </div>
      </div>

      <fieldset className="space-y-2" disabled={busy}>
        <legend className="text-sm font-medium text-foreground flex items-center gap-1"><MapPin className="w-4 h-4" />Location (optional)</legend>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
          <div className="space-y-1">
            <Label htmlFor="evidence-lat" className="text-xs">Latitude</Label>
            <Input id="evidence-lat" inputMode="decimal" value={lat} onChange={(e) => { setLat(e.target.value); setSource('MANUAL'); }} placeholder="12.971600" className="bg-background" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="evidence-lng" className="text-xs">Longitude</Label>
            <Input id="evidence-lng" inputMode="decimal" value={lng} onChange={(e) => { setLng(e.target.value); setSource('MANUAL'); }} placeholder="77.594600" className="bg-background" />
          </div>
          <Button type="button" variant="outline" onClick={useDeviceLocation} disabled={locating}>{locating ? 'Locating...' : 'Use my location'}</Button>
        </div>
        <p className="text-xs text-muted-foreground">Location is reported by your device or typed by you and is stored as such. It is not verified and does not prove where the photo was taken.</p>
      </fieldset>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}>{busy ? 'Uploading...' : 'Attach evidence'}</Button>
    </form>
  );
}
