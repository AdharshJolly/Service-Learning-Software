"use client";

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { DateTimePicker } from '@/components/ui/date-picker';
import { Camera, MapPin } from 'lucide-react';
import { GeotagCamera } from './geotag-camera';
import { EVIDENCE_ALLOWED_MIME_TYPES, EVIDENCE_MAX_BYTES } from '@/lib/api/limits';
import { api, type EvidenceItem, type LocationSource } from '@/lib/api';

/**
 * Evidence upload. The client-side checks are a convenience for fast feedback only: the API validates the
 * file's real content, size, ownership and project state again. Location is optional and unverified —
 * browser geolocation is a convenience that pre-fills the fields, never proof the team was there.
 */
export function EvidenceUploadForm({ visitId, onUploaded, onAddLater }: Readonly<{
  visitId: string;
  onUploaded: (evidence: EvidenceItem) => Promise<void> | void;
  onAddLater?: () => void;
}>) {
  const [busy, setBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [uploaded, setUploaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missingCoordinate, setMissingCoordinate] = useState<'latitude' | 'longitude' | null>(null);
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [source, setSource] = useState<LocationSource>('MANUAL');
  const [locating, setLocating] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const cameraButton = useRef<HTMLButtonElement>(null);
  const [capturedAt, setCapturedAt] = useState<string | null>(null);

  function closeCamera() {
    setCameraOpen(false);
    requestAnimationFrame(() => cameraButton.current?.focus());
  }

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
        setMissingCoordinate(null);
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
    const hasLatitude = lat.trim() !== '';
    const hasLongitude = lng.trim() !== '';
    if (hasLatitude !== hasLongitude) {
      const missing = hasLatitude ? 'longitude' : 'latitude';
      setMissingCoordinate(missing);
      e.currentTarget.querySelector<HTMLInputElement>(`[name="${missing}"]`)?.focus();
      return;
    }
    setMissingCoordinate(null);
    const hasCoords = hasLatitude;

    setBusy(true);
    setError(null);
    try {
      const { evidence } = await api.uploadEvidence(visitId, file, {
        caption: String(fd.get('caption') ?? '').trim() || undefined,
        capturedAt: capturedAt ?? undefined,
        ...(hasCoords ? { latitude: Number(lat), longitude: Number(lng), locationSource: source } : {}),
      });
      formRef.current?.reset();
      setLat(''); setLng(''); setSource('MANUAL'); setCapturedAt(null);
      await onUploaded(evidence);
      setUploaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {cameraOpen && (
        <GeotagCamera visitId={visitId} onBack={closeCamera} onUploaded={async (evidence) => {
          await onUploaded(evidence);
          setUploaded(true);
        }} />
      )}
      <form ref={formRef} hidden={cameraOpen} onSubmit={handle} className="space-y-4 rounded-lg border border-border bg-surface-sunken p-4" aria-label="Attach evidence">
        <Button ref={cameraButton} type="button" variant="outline" disabled={busy || locating} onClick={() => setCameraOpen(true)}>
          <Camera className="size-4" aria-hidden="true" />Add geotag photo
        </Button>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={`File (JPEG, PNG, WebP or PDF, up to ${EVIDENCE_MAX_BYTES / 1024 / 1024} MB)`}>
            <Input name="file" type="file" required accept={EVIDENCE_ALLOWED_MIME_TYPES.join(',')} disabled={busy} />
          </Field>
          <Field label="Caption" optional>
            <Input name="caption" maxLength={1000} disabled={busy} placeholder="What does this show?" />
          </Field>
          <Field label="Captured at" optional>
            <DateTimePicker value={capturedAt} onChange={setCapturedAt} maxInstant={new Date().toISOString()} disabled={busy} />
          </Field>
        </div>

        <fieldset className="space-y-2" disabled={busy}>
          <legend className="flex items-center gap-1 text-sm font-medium text-foreground"><MapPin className="h-4 w-4" aria-hidden="true" />Location (optional)</legend>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
            <Field label="Latitude" error={missingCoordinate === 'latitude' ? 'Enter both coordinates or leave both empty.' : undefined}>
              <Input name="latitude" inputMode="decimal" value={lat} onChange={(e) => { setLat(e.target.value); setMissingCoordinate(null); setSource('MANUAL'); }} placeholder="12.971600" />
            </Field>
            <Field label="Longitude" error={missingCoordinate === 'longitude' ? 'Enter both coordinates or leave both empty.' : undefined}>
              <Input name="longitude" inputMode="decimal" value={lng} onChange={(e) => { setLng(e.target.value); setMissingCoordinate(null); setSource('MANUAL'); }} placeholder="77.594600" />
            </Field>
            <Button type="button" variant="outline" onClick={useDeviceLocation} disabled={locating}>{locating ? 'Locating...' : 'Use my location'}</Button>
          </div>
          <p className="text-caption text-foreground-muted">Location is reported by your device or typed by you and is stored as such. It is not verified and does not prove where the photo was taken.</p>
        </fieldset>

        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={busy}>{busy ? 'Uploading…' : 'Attach evidence'}</Button>
          {onAddLater && <Button type="button" variant="outline" disabled={busy} onClick={onAddLater}>{uploaded ? 'Done' : 'Add later'}</Button>}
        </div>
        <span className="sr-only" aria-live="polite">{busy ? 'Uploading evidence' : ''}</span>
      </form>
    </>
  );
}
