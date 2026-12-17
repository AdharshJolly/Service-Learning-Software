'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { attachEvidence } from '@/lib/offline-student';
import { type EvidenceItem } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InlineAlert } from '@/components/ui/alert';

interface Capture {
  file: File;
  capturedAt: string;
  latitude: number;
  longitude: number;
}

export function isMobileCameraDevice() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

function locate() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 15_000,
    });
  });
}

async function photograph(video: HTMLVideoElement): Promise<Capture> {
  let position: GeolocationPosition;
  try {
    position = await locate();
  } catch {
    throw new Error('Could not get your location. Allow location access and try taking the photo again.');
  }
  const capturedAt = new Date().toISOString();
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not capture a photo.');
  context.drawImage(video, 0, 0, canvas.width, canvas.height);

  const { latitude, longitude } = position.coords;
  const lines = [
    `GPS ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`,
    `${capturedAt.slice(0, 19).replace('T', ' ')} UTC`,
  ];
  const fontSize = Math.max(1, Math.floor(Math.min(canvas.width / 24, canvas.height / 10)));
  const padding = Math.ceil(fontSize * 0.75);
  const height = 2 * padding + 3 * fontSize;
  context.fillStyle = 'rgba(0, 0, 0, 0.82)';
  context.fillRect(0, canvas.height - height, canvas.width, height);
  context.fillStyle = '#fff';
  context.font = `600 ${fontSize}px sans-serif`;
  context.textBaseline = 'top';
  lines.forEach((line, index) => {
    context.fillText(line, padding, canvas.height - height + padding + index * fontSize * 1.5, canvas.width - 2 * padding);
  });

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
  if (!blob) throw new Error('Could not prepare the photo. Try taking it again.');
  const file = new File([blob], `geotag-${Date.parse(capturedAt)}.jpg`, { type: 'image/jpeg' });
  return { file, capturedAt, latitude, longitude };
}

export function GeotagCamera({ visitId, onBack, onUploaded }: Readonly<{
  visitId: string;
  onBack: () => void;
  onUploaded: (evidence: EvidenceItem) => void | Promise<void>;
}>) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [mobile] = useState(() => typeof navigator !== 'undefined' && isMobileCameraDevice());
  const [attempt, setAttempt] = useState(0);
  const [starting, setStarting] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [caption, setCaption] = useState('');

  useEffect(() => { headingRef.current?.focus(); }, []);

  useEffect(() => {
    if (!mobile || capture || !attempt) return;
    if (!navigator.mediaDevices?.getUserMedia || !navigator.geolocation) {
      setError('Camera and location access require a supported mobile browser on a secure connection.');
      return;
    }
    let cancelled = false;
    let stream: MediaStream | undefined;
    async function openCamera() {
      setStarting(true);
      try {
        await locate();
      } catch {
        if (!cancelled) {
          setError('Allow location access to take a geotagged photo, then try again.');
          setStarting(false);
        }
        return;
      }
      if (cancelled) return;
      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        if (videoRef.current) videoRef.current.srcObject = media;
      } catch {
        if (!cancelled) setError('Could not open the camera. Allow camera access in your browser and try again.');
      } finally {
        if (!cancelled) setStarting(false);
      }
    }
    void openCamera();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [attempt, capture, mobile]);

  useEffect(() => {
    if (!capture) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(capture.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [capture]);

  async function takePhoto() {
    const video = videoRef.current;
    if (!video?.videoWidth || !video.videoHeight || busy) return;
    setBusy(true);
    setError(null);
    try {
      setCapture(await photograph(video));
      setReady(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not capture a geotagged photo.');
    } finally {
      setBusy(false);
    }
  }

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!capture || uploading) return;
    setUploading(true);
    setError(null);
    try {
      const upload = await attachEvidence(visitId, capture.file, {
        caption: caption.trim() || undefined,
        capturedAt: capture.capturedAt,
        latitude: capture.latitude,
        longitude: capture.longitude,
        locationSource: 'DEVICE',
      });
      if (upload) await onUploaded(upload.evidence);
      onBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload the photo.');
    } finally {
      setUploading(false);
    }
  }

  return (
    <section aria-label="Geotag photo" className="space-y-4 rounded-lg border border-border bg-surface-sunken p-4">
      <h3 ref={headingRef} tabIndex={-1} className="text-h3">Geotag photo</h3>
      {!mobile ? (
        <InlineAlert tone="info" title="Geotag photo capture is only available on a mobile device.">
          Open <Link href={`/student/visits/${visitId}`} className="underline underline-offset-2">this visit</Link> on your phone to take a geotagged photo.
        </InlineAlert>
      ) : (
        <>
          {capture ? (
            <form className="space-y-4" onSubmit={upload}>
              {/* A local blob URL has no server image source to optimise. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {preview && <img src={preview} alt="Captured geotag preview" className="max-h-[55svh] w-full rounded-lg bg-background object-contain" />}
              <Field label="Caption" optional>
                <Input value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={1000} disabled={uploading} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" loading={uploading}>Upload geotag photo</Button>
                <Button variant="outline" disabled={uploading} onClick={() => { setCapture(null); setError(null); }}>Retake</Button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <video ref={videoRef} aria-label="Live camera preview" autoPlay muted playsInline onPlaying={() => setReady(true)} className="aspect-[4/3] max-h-[55svh] w-full rounded-lg bg-background object-contain" />
              <p className="text-sm text-foreground-muted">Geotagged photos need your location and camera permissions. Your coordinates and capture time are added to the photo. You can review it before uploading.</p>
              {ready ? (
                <Button onClick={takePhoto} loading={busy}>{busy ? 'Getting location…' : 'Take photo'}</Button>
              ) : (
                <Button loading={starting} onClick={() => { setError(null); setAttempt((value) => value + 1); }}>
                  {starting ? 'Requesting access…' : 'Allow location and camera'}
                </Button>
              )}
            </div>
          )}
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        </>
      )}
      <Button variant="outline" disabled={busy || uploading} onClick={onBack}>Back to file upload</Button>
    </section>
  );
}
