'use client';

import { useEffect, useRef, useState } from 'react';
import { attachEvidence } from '@/lib/offline-student';
import { type EvidenceItem } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InlineAlert } from '@/components/ui/alert';
import { formatBytes } from './evidence-list';
import { EVIDENCE_MAX_BYTES_BY_KIND, formatMegabytes, normalizeEvidenceMimeType } from '@/lib/api/limits';

/**
 * In-app audio recording. Video is upload-only: phone cameras record far more than the upload cap allows
 * in a browser recording, so students upload a (compressed) file instead.
 */

/** Longest recording allowed, chosen so a recording stays well under the audio upload cap. */
export const MAX_RECORDING_SECONDS = 600;

// Tried in order. WebM first (Chrome, Firefox, Android), MP4 for Safari/iOS.
const CANDIDATE_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

const AUDIO_BITRATE: MediaRecorderOptions = { audioBitsPerSecond: 96_000 };

const EXTENSION: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg' };

export function pickRecordingType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return CANDIDATE_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

/**
 * The upload type for a recorded blob: codec parameters are stripped, and a recording that a browser
 * labelled as video/* (Safari does this for mp4) is relabelled as audio so the API can classify it.
 */
export function recordingUploadType(blobType: string, fallback: string): string | null {
  const mime = normalizeEvidenceMimeType(blobType || fallback);
  if (!mime) return null;
  if (mime.startsWith('video/')) return normalizeEvidenceMimeType(mime.replace('video/', 'audio/'));
  return mime;
}

export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

interface Recording {
  file: File;
  capturedAt: string;
  seconds: number;
}

export function AudioRecorderPanel({ visitId, onBack, onUploaded }: Readonly<{
  visitId: string;
  onBack: () => void;
  onUploaded: (evidence: EvidenceItem) => void | Promise<void>;
}>) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<{ iso: string; ms: number } | null>(null);
  const [streamReady, setStreamReady] = useState(false);
  const [starting, setStarting] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<Recording | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { headingRef.current?.focus(); }, []);

  function stopStream() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setStreamReady(false);
  }

  // Release the microphone whenever the panel closes.
  const unmountedRef = useRef(false);
  useEffect(() => {
    // Strict Mode runs setup, cleanup, setup in development: reset the flag on every setup.
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    if (!result) { setPreview(null); return; }
    const url = URL.createObjectURL(result.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      const started = startedAtRef.current;
      if (!started) return;
      const seconds = Math.floor((Date.now() - started.ms) / 1000);
      setElapsed(seconds);
      if (seconds >= MAX_RECORDING_SECONDS) recorderRef.current?.stop();
    }, 250);
    return () => clearInterval(timer);
  }, [recording]);

  async function openMicrophone() {
    if (!navigator.mediaDevices?.getUserMedia || !pickRecordingType()) {
      setError('This browser cannot record audio. Use a recent Chrome, Firefox, Edge or Safari on a secure connection, or upload a file instead.');
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      // The panel may have closed while the permission prompt was open: release the microphone at once.
      if (unmountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      setStreamReady(true);
    } catch {
      if (!unmountedRef.current) setError('Could not open the microphone. Allow access in your browser and try again.');
    } finally {
      if (!unmountedRef.current) setStarting(false);
    }
  }

  function startRecording() {
    const stream = streamRef.current;
    const type = pickRecordingType();
    if (!stream || !type) return;
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType: type, ...AUDIO_BITRATE });
    } catch {
      setError('This browser cannot record audio. Upload a file instead.');
      return;
    }
    chunksRef.current = [];
    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
    recorder.onstop = () => {
      setRecording(false);
      const started = startedAtRef.current;
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || type });
      stopStream();
      const uploadType = recordingUploadType(blob.type, type);
      if (!started || blob.size === 0 || !uploadType) {
        setError('The audio recording was empty. Try again.');
        return;
      }
      if (blob.size > EVIDENCE_MAX_BYTES_BY_KIND.AUDIO) {
        setError(`The recording is larger than ${formatMegabytes(EVIDENCE_MAX_BYTES_BY_KIND.AUDIO)}. Record a shorter clip.`);
        return;
      }
      const extension = EXTENSION[uploadType] ?? 'bin';
      const file = new File([blob], `audio-${started.ms}.${extension}`, { type: uploadType });
      setResult({ file, capturedAt: started.iso, seconds: Math.max(1, Math.round((Date.now() - started.ms) / 1000)) });
    };
    recorder.onerror = () => {
      setError('Recording stopped because of a browser error. Try again.');
      setRecording(false);
    };
    const now = new Date();
    startedAtRef.current = { iso: now.toISOString(), ms: now.getTime() };
    setElapsed(0);
    setError(null);
    try {
      recorder.start(1000);
    } catch {
      // The stream can end (device unplugged, permission revoked) between opening and starting.
      stopStream();
      setError('Could not start recording. Allow microphone access and try again.');
      return;
    }
    recorderRef.current = recorder;
    setRecording(true);
  }

  function stopRecording() {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }

  function retake() {
    setResult(null);
    setCaption('');
    setError(null);
    void openMicrophone();
  }

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!result || uploading) return;
    setUploading(true);
    setError(null);
    try {
      const upload = await attachEvidence(visitId, result.file, {
        caption: caption.trim() || undefined,
        capturedAt: result.capturedAt,
      });
      if (upload) await onUploaded(upload.evidence);
      onBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload the audio.');
    } finally {
      setUploading(false);
    }
  }

  let control: React.ReactNode;
  if (!streamReady) {
    control = (
      <Button loading={starting} onClick={() => void openMicrophone()}>
        {starting ? 'Requesting access…' : 'Allow microphone'}
      </Button>
    );
  } else if (recording) {
    control = <Button variant="destructive" onClick={stopRecording}>Stop recording</Button>;
  } else {
    control = <Button onClick={startRecording}>Start recording</Button>;
  }

  let liveMessage = '';
  if (recording) liveMessage = 'Recording audio';
  else if (result) liveMessage = 'Audio recorded, ready to upload';

  return (
    <section aria-label="Record audio" className="space-y-4 rounded-lg border border-border bg-surface-sunken p-4">
      <h3 ref={headingRef} tabIndex={-1} className="text-h3">Record audio</h3>
      {result ? (
        <form className="space-y-4" onSubmit={upload}>
          {preview && <audio src={preview} controls aria-label="Recorded audio preview" className="w-full"><track kind="captions" /></audio>}
          <p className="text-sm text-foreground-muted">{formatDuration(result.seconds)} recorded · {formatBytes(result.file.size)}</p>
          <Field label="Caption" optional>
            <Input value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={1000} disabled={uploading} placeholder="What does this show?" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={uploading}>{uploading ? 'Uploading…' : 'Upload audio'}</Button>
            <Button type="button" variant="outline" disabled={uploading} onClick={retake}>Record again</Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-foreground-muted">
            Needs microphone access. Recordings stop automatically after {formatDuration(MAX_RECORDING_SECONDS)}. You can play it back before uploading.
          </p>
          {recording && (
            <p className="flex items-center gap-2 text-sm font-medium text-foreground" role="timer" aria-live="off">
              <span className="inline-block size-2.5 animate-pulse rounded-full bg-danger-icon" aria-hidden="true" />
              Recording {formatDuration(elapsed)} / {formatDuration(MAX_RECORDING_SECONDS)}
            </p>
          )}
          {control}
        </div>
      )}
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}
      <span className="sr-only" aria-live="polite">{liveMessage}</span>
      <Button variant="outline" disabled={uploading || recording} onClick={onBack}>Back to file upload</Button>
    </section>
  );
}
