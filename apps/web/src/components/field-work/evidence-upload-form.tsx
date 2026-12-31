"use client";

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { DateTimePicker } from '@/components/ui/date-picker';
import { PortalIcon } from '@/components/ui/portal-icon';
import { GeotagCamera } from './geotag-camera';
import { AudioRecorderPanel } from './media-recorder';
import { EVIDENCE_ACCEPT_ATTRIBUTE, EVIDENCE_MAX_BYTES, EVIDENCE_MAX_BYTES_BY_KIND, evidenceKindOfFile, evidenceSizeProblem, formatMegabytes } from '@/lib/api/limits';
import { attachEvidence, onStudentSync } from '@/lib/offline-student';
import { ApiError, type EvidenceItem, type LocationSource } from '@/lib/api';

const UNSUPPORTED_TYPE_MESSAGE = 'Only photos (JPEG, PNG, WebP), PDF, video (MP4, MOV, WebM) or audio (WebM, Ogg, MP3, M4A, WAV) files are accepted.';

/** Why a chosen file cannot be uploaded, or null when it passes the client-side checks. */
const failureMessage = (err: unknown) => (err instanceof Error ? err.message : 'Upload failed');

function fileProblem(file: File): string | null {
  const kind = evidenceKindOfFile(file);
  if (!kind) return UNSUPPORTED_TYPE_MESSAGE;
  // No type and no known extension: the server identifies it from its bytes and applies the right cap.
  if (kind === 'unknown') return file.size > EVIDENCE_MAX_BYTES ? evidenceSizeProblem('VIDEO', file.size) : null;
  return evidenceSizeProblem(kind, file.size);
}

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
  const [recorderOpen, setRecorderOpen] = useState(false);
  const captureOpen = cameraOpen || recorderOpen;
  const [uploaded, setUploaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  let submitLabel = 'Attach evidence';
  if (busy) submitLabel = 'Uploading…';
  else if (canRetry) submitLabel = 'Retry upload';
  const [uploadedFile, setUploadedFile] = useState<string | null>(null);
  const [queuedFile, setQueuedFile] = useState<{ id: string; name: string } | null>(null);
  // Clear the notice only when the file it names has uploaded; other queued files for this visit do not count.
  useEffect(() => onStudentSync((result) => {
    if (result.kind !== 'file') return;
    const done = result.fileIds;
    setQueuedFile(current => (current && done.includes(current.id) ? null : current));
  }), []);
  const [missingCoordinate, setMissingCoordinate] = useState<'latitude' | 'longitude' | null>(null);
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [source, setSource] = useState<LocationSource>('MANUAL');
  const [locating, setLocating] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const cameraButton = useRef<HTMLButtonElement>(null);
  const audioButton = useRef<HTMLButtonElement>(null);
  const [capturedAt, setCapturedAt] = useState<string | null>(null);

  function closeCamera() {
    setCameraOpen(false);
    requestAnimationFrame(() => cameraButton.current?.focus());
  }

  function closeRecorder() {
    setRecorderOpen(false);
    requestAnimationFrame(() => audioButton.current?.focus());
  }

  function checkChosenFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setCanRetry(false);
    setUploadedFile(null);
    setError(file ? fileProblem(file) : null);
  }

  async function handleCaptured(evidence: EvidenceItem) {
    await onUploaded(evidence);
    setUploaded(true);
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
    const problem = fileProblem(file);
    if (problem) { setError(problem); return; }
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
    setCanRetry(false);
    setUploadedFile(null);
    setQueuedFile(null);
    let evidence: EvidenceItem;
    try {
      const queuedId = crypto.randomUUID();
      const result = await attachEvidence(visitId, file, {
        caption: String(fd.get('caption') ?? '').trim() || undefined,
        capturedAt: capturedAt ?? undefined,
        ...(hasCoords ? { latitude: Number(lat), longitude: Number(lng), locationSource: source } : {}),
      }, queuedId);
      if (!result) {
        formRef.current?.reset();
        setLat(''); setLng(''); setSource('MANUAL'); setCapturedAt(null);
        setBusy(false);
        setUploaded(true);
        setQueuedFile({ id: queuedId, name: file.name });
        return;
      }
      evidence = result.evidence;
    } catch (err) {
      const retryable = err instanceof TypeError || (err instanceof ApiError && err.status >= 500);
      setCanRetry(retryable);
      setError(retryable
        ? 'The upload could not be confirmed. Your file and details are still selected. Check the visit’s evidence if the connection dropped mid-upload, then retry if needed.'
        : failureMessage(err));
      setBusy(false);
      return;
    }

    formRef.current?.reset();
    setLat(''); setLng(''); setSource('MANUAL'); setCapturedAt(null);
    setUploaded(true);
    setUploadedFile(evidence.fileName);
    try {
      await onUploaded(evidence);
    } catch {
      setError('The file was uploaded. Refresh the visit if it hasn’t appeared in the evidence list.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {cameraOpen && (
        <GeotagCamera visitId={visitId} onBack={closeCamera} onUploaded={handleCaptured} />
      )}
      {recorderOpen && <AudioRecorderPanel visitId={visitId} onBack={closeRecorder} onUploaded={handleCaptured} />}
      <form ref={formRef} hidden={captureOpen} onSubmit={handle} className="space-y-4 rounded-lg border border-border bg-surface-sunken p-4" aria-label="Attach evidence">
        <div className="flex flex-wrap gap-2">
          <Button ref={cameraButton} type="button" variant="outline" disabled={busy || locating} onClick={() => setCameraOpen(true)}>
            <PortalIcon name="camera" />Add geotag photo
          </Button>
          <Button ref={audioButton} type="button" variant="outline" disabled={busy || locating} onClick={() => setRecorderOpen(true)}>
            <PortalIcon name="audio" />Record audio
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="File" description={`Photos and PDF up to ${formatMegabytes(EVIDENCE_MAX_BYTES_BY_KIND.PHOTO)}. Audio up to ${formatMegabytes(EVIDENCE_MAX_BYTES_BY_KIND.AUDIO)}. Video up to ${formatMegabytes(EVIDENCE_MAX_BYTES_BY_KIND.VIDEO)}.`}>
            <Input name="file" type="file" required accept={EVIDENCE_ACCEPT_ATTRIBUTE} disabled={busy} onChange={checkChosenFile} />
          </Field>
          <Field label="Caption" optional>
            <Input name="caption" maxLength={1000} disabled={busy} placeholder="What does this show?" />
          </Field>
          <Field label="Captured at" optional>
            <DateTimePicker value={capturedAt} onChange={setCapturedAt} maxInstant="now" disabled={busy} />
          </Field>
        </div>

        <fieldset className="space-y-2" disabled={busy}>
          <legend className="flex items-center gap-1 text-sm font-medium text-foreground"><PortalIcon name="visits" />Location (optional)</legend>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
            <Field label="Latitude" error={missingCoordinate === 'latitude' ? 'Enter both coordinates or leave both empty.' : undefined}>
              <Input name="latitude" inputMode="decimal" value={lat} onChange={(e) => { setLat(e.target.value); setMissingCoordinate(null); setSource('MANUAL'); }} placeholder="12.971600" />
            </Field>
            <Field label="Longitude" error={missingCoordinate === 'longitude' ? 'Enter both coordinates or leave both empty.' : undefined}>
              <Input name="longitude" inputMode="decimal" value={lng} onChange={(e) => { setLng(e.target.value); setMissingCoordinate(null); setSource('MANUAL'); }} placeholder="77.594600" />
            </Field>
            <Button type="button" variant="outline" onClick={useDeviceLocation} disabled={locating}>{locating ? 'Locating...' : 'Use my location'}</Button>
          </div>
          <p className="text-caption text-foreground-muted">Location is reported by your device or typed by you and is stored as such. It is not verified and does not prove where the file was captured.</p>
        </fieldset>

        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {queuedFile && <output className="block break-words text-sm text-warning-text">Saved {queuedFile.name} on this device. It is not uploaded yet and will send when you are back online.</output>}
        {uploadedFile && <output className="block break-words text-sm text-success-text">Uploaded {uploadedFile}.</output>}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={busy} disabled={busy}>{submitLabel}</Button>
          {onAddLater && <Button type="button" variant="outline" disabled={busy} onClick={onAddLater}>{uploaded ? 'Done' : 'Add later'}</Button>}
        </div>
        <span className="sr-only" aria-live="polite">{busy ? 'Uploading evidence' : ''}</span>
      </form>
    </>
  );
}
