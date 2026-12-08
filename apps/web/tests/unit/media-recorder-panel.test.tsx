import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api', () => ({ api: { uploadEvidence: vi.fn() } }));

import { AudioRecorderPanel } from '@/components/field-work/media-recorder';

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
const originalRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;

function mockStream() {
  const stop = vi.fn();
  return { stop, stream: { getTracks: () => [{ stop }] } };
}

function setGetUserMedia(impl: () => Promise<unknown>) {
  const getUserMedia = vi.fn(impl);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  return getUserMedia;
}

function setRecorder(start: () => void) {
  class FakeRecorder {
    static isTypeSupported = () => true;
    mimeType = 'audio/webm';
    state = 'inactive';
    start = start;
    stop = vi.fn();
  }
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = FakeRecorder;
}

const props = { visitId: 'v1', onBack: vi.fn(), onUploaded: vi.fn() };

describe('AudioRecorderPanel', () => {
  beforeEach(() => setRecorder(vi.fn()));
  afterEach(() => {
    if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices);
    else delete (navigator as { mediaDevices?: unknown }).mediaDevices;
    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = originalRecorder;
  });

  it('releases a microphone granted after the panel closed', async () => {
    const { stop, stream } = mockStream();
    let grant!: (s: unknown) => void;
    setGetUserMedia(() => new Promise((resolve) => { grant = resolve; }));
    const { unmount } = render(<AudioRecorderPanel {...props} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Allow microphone' }));
    unmount();
    await act(async () => { grant(stream); });
    expect(stop).toHaveBeenCalled();
  });

  it('returns to the permission step when the recorder cannot start', async () => {
    const { stop, stream } = mockStream();
    setGetUserMedia(() => Promise.resolve(stream));
    setRecorder(() => { throw new Error('InvalidStateError'); });
    const u = userEvent.setup();
    render(<AudioRecorderPanel {...props} />);
    await u.click(screen.getByRole('button', { name: 'Allow microphone' }));
    await u.click(await screen.findByRole('button', { name: 'Start recording' }));
    expect(screen.getByText('Could not start recording. Allow microphone access and try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Allow microphone' })).toBeInTheDocument();
    expect(stop).toHaveBeenCalled();
  });
});
