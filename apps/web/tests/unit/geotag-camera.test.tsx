import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ uploadEvidence: vi.fn() }));
vi.mock('@/lib/api', () => ({ api: { uploadEvidence: h.uploadEvidence } }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

import { GeotagCamera, isMobileCameraDevice } from '@/components/field-work/geotag-camera';

const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 13) Mobile Safari';
const originals: Record<string, PropertyDescriptor | undefined> = {};

function setNav(key: string, value: unknown) {
  if (!(key in originals)) originals[key] = Object.getOwnPropertyDescriptor(navigator, key);
  Object.defineProperty(navigator, key, { value, configurable: true });
}

function mockGeo(mode: 'ok' | 'fail') {
  setNav('geolocation', {
    getCurrentPosition: (ok: (p: unknown) => void, fail: (e: unknown) => void) => {
      if (mode === 'ok') ok({ coords: { latitude: 12.9716, longitude: 77.5946 } });
      else fail(new Error('denied'));
    },
  });
}

function mockMedia(impl?: () => Promise<unknown>) {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] };
  const getUserMedia = vi.fn(impl ?? (() => Promise.resolve(stream)));
  setNav('mediaDevices', { getUserMedia });
  return { stop, getUserMedia };
}

function mockCanvas(opts: { ctx?: boolean; blob?: boolean } = {}) {
  const ctx = { drawImage: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(), fillStyle: '', font: '', textBaseline: '' };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => (opts.ctx === false ? null : ctx)) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((cb: (b: Blob | null) => void) => {
    cb(opts.blob === false ? null : new Blob(['x'], { type: 'image/jpeg' }));
  }) as never);
  return ctx;
}

function setVideoSize(w: number, hgt: number) {
  const video = screen.getByLabelText('Live camera preview') as HTMLVideoElement;
  Object.defineProperty(video, 'videoWidth', { value: w, configurable: true });
  Object.defineProperty(video, 'videoHeight', { value: hgt, configurable: true });
  return video;
}

async function startCamera(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Allow location and camera' }));
  const video = screen.getByLabelText('Live camera preview');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Allow location and camera' })).not.toBeDisabled());
  fireEvent.playing(video);
  return video;
}

beforeEach(() => {
  vi.clearAllMocks();
  setNav('userAgent', MOBILE_UA);
  setNav('maxTouchPoints', 0);
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const [key, desc] of Object.entries(originals)) {
    if (desc) Object.defineProperty(navigator, key, desc);
    else delete (navigator as unknown as Record<string, unknown>)[key];
  }
});

describe('isMobileCameraDevice', () => {
  it('detects phone user agents and touch Macs, not desktops', () => {
    expect(isMobileCameraDevice()).toBe(true);
    setNav('userAgent', 'Mozilla/5.0 (Windows NT 10.0)');
    expect(isMobileCameraDevice()).toBe(false);
    setNav('userAgent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X)');
    setNav('maxTouchPoints', 5);
    expect(isMobileCameraDevice()).toBe(true);
  });
});

describe('GeotagCamera', () => {
  it('explains that capture needs a mobile device and goes back', async () => {
    setNav('userAgent', 'Mozilla/5.0 (Windows NT 10.0)');
    const onBack = vi.fn();
    render(<GeotagCamera visitId="v1" onBack={onBack} onUploaded={vi.fn()} />);
    expect(screen.getByText(/only available on a mobile device/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'this visit' })).toHaveAttribute('href', '/student/visits/v1');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back to file upload' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('reports an unsupported browser when camera APIs are missing', async () => {
    setNav('mediaDevices', undefined);
    mockGeo('ok');
    render(<GeotagCamera visitId="v1" onBack={vi.fn()} onUploaded={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Allow location and camera' }));
    expect(await screen.findByText(/require a supported mobile browser/i)).toBeInTheDocument();
  });

  it('asks for location access when geolocation is denied', async () => {
    mockGeo('fail');
    mockMedia();
    render(<GeotagCamera visitId="v1" onBack={vi.fn()} onUploaded={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Allow location and camera' }));
    expect(await screen.findByText(/Allow location access to take a geotagged photo/i)).toBeInTheDocument();
  });

  it('reports a camera that cannot be opened', async () => {
    mockGeo('ok');
    mockMedia(() => Promise.reject(new Error('nope')));
    render(<GeotagCamera visitId="v1" onBack={vi.fn()} onUploaded={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Allow location and camera' }));
    expect(await screen.findByText(/Could not open the camera/i)).toBeInTheDocument();
  });

  it('stops the camera stream on unmount', async () => {
    mockGeo('ok');
    const { stop, getUserMedia } = mockMedia();
    const view = render(<GeotagCamera visitId="v1" onBack={vi.fn()} onUploaded={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Allow location and camera' }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Allow location and camera' })).not.toBeDisabled());
    view.unmount();
    expect(stop).toHaveBeenCalled();
  });

  it('takes a photo, shows a preview, retakes, and uploads with the caption', async () => {
    mockGeo('ok');
    mockMedia();
    mockCanvas();
    h.uploadEvidence.mockResolvedValue({ evidence: { id: 'e1' } });
    const onBack = vi.fn();
    const onUploaded = vi.fn();
    const user = userEvent.setup();
    render(<GeotagCamera visitId="v1" onBack={onBack} onUploaded={onUploaded} />);
    await startCamera(user);
    setVideoSize(3200, 2400);
    await user.click(await screen.findByRole('button', { name: 'Take photo' }));
    expect(await screen.findByAltText('Captured geotag preview')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retake' }));
    expect(screen.getByLabelText('Live camera preview')).toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalled();

    await startCamera(user);
    setVideoSize(800, 600);
    await user.click(await screen.findByRole('button', { name: 'Take photo' }));
    await screen.findByAltText('Captured geotag preview');
    await user.type(screen.getByLabelText(/Caption/), '  Well site  ');
    await user.click(screen.getByRole('button', { name: 'Upload geotag photo' }));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
    expect(h.uploadEvidence).toHaveBeenCalledWith('v1', expect.any(File), expect.objectContaining({
      caption: 'Well site', latitude: 12.9716, longitude: 77.5946, locationSource: 'DEVICE',
    }));
    expect(onUploaded).toHaveBeenCalledWith({ id: 'e1' });
  });

  it('shows the upload error and stays on the preview', async () => {
    mockGeo('ok');
    mockMedia();
    mockCanvas();
    h.uploadEvidence.mockRejectedValue(new Error('Too large'));
    const onBack = vi.fn();
    const user = userEvent.setup();
    render(<GeotagCamera visitId="v1" onBack={onBack} onUploaded={vi.fn()} />);
    await startCamera(user);
    setVideoSize(800, 600);
    await user.click(await screen.findByRole('button', { name: 'Take photo' }));
    await screen.findByAltText('Captured geotag preview');
    await user.click(screen.getByRole('button', { name: 'Upload geotag photo' }));
    expect(await screen.findByText('Too large')).toBeInTheDocument();
    expect(onBack).not.toHaveBeenCalled();
  });

  it('uses a generic upload message for non-Error failures', async () => {
    mockGeo('ok');
    mockMedia();
    mockCanvas();
    h.uploadEvidence.mockRejectedValue('boom');
    const user = userEvent.setup();
    render(<GeotagCamera visitId="v1" onBack={vi.fn()} onUploaded={vi.fn()} />);
    await startCamera(user);
    setVideoSize(800, 600);
    await user.click(await screen.findByRole('button', { name: 'Take photo' }));
    await screen.findByAltText('Captured geotag preview');
    await user.click(screen.getByRole('button', { name: 'Upload geotag photo' }));
    expect(await screen.findByText('Could not upload the photo.')).toBeInTheDocument();
  });

  it('reports a failed location lookup while taking the photo', async () => {
    mockGeo('ok');
    mockMedia();
    mockCanvas();
    const user = userEvent.setup();
    render(<GeotagCamera visitId="v1" onBack={vi.fn()} onUploaded={vi.fn()} />);
    await startCamera(user);
    setVideoSize(800, 600);
    mockGeo('fail');
    await user.click(await screen.findByRole('button', { name: 'Take photo' }));
    expect(await screen.findByText(/Could not get your location/i)).toBeInTheDocument();
  });

  it('reports a browser that cannot create a canvas context', async () => {
    mockGeo('ok');
    mockMedia();
    mockCanvas({ ctx: false });
    const user = userEvent.setup();
    render(<GeotagCamera visitId="v1" onBack={vi.fn()} onUploaded={vi.fn()} />);
    await startCamera(user);
    setVideoSize(800, 600);
    await user.click(await screen.findByRole('button', { name: 'Take photo' }));
    expect(await screen.findByText('This browser could not capture a photo.')).toBeInTheDocument();
  });

  it('reports a photo that could not be encoded', async () => {
    mockGeo('ok');
    mockMedia();
    mockCanvas({ blob: false });
    const user = userEvent.setup();
    render(<GeotagCamera visitId="v1" onBack={vi.fn()} onUploaded={vi.fn()} />);
    await startCamera(user);
    setVideoSize(800, 600);
    await user.click(await screen.findByRole('button', { name: 'Take photo' }));
    expect(await screen.findByText(/Could not prepare the photo/i)).toBeInTheDocument();
  });

  it('ignores Take photo until the video has dimensions', async () => {
    mockGeo('ok');
    mockMedia();
    mockCanvas();
    const user = userEvent.setup();
    render(<GeotagCamera visitId="v1" onBack={vi.fn()} onUploaded={vi.fn()} />);
    await startCamera(user);
    await user.click(await screen.findByRole('button', { name: 'Take photo' }));
    expect(screen.queryByAltText('Captured geotag preview')).not.toBeInTheDocument();
    await act(async () => {});
  });
});
