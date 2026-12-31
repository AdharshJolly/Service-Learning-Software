import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { kind: string; id?: string; fileIds?: string[] };
const { attach, sync } = vi.hoisted(() => ({ attach: vi.fn(), sync: { listener: null as null | ((r: Result) => void) } }));

vi.mock('@/lib/offline-student', () => ({
  attachEvidence: attach,
  onStudentSync: (listener: (r: Result) => void) => {
    sync.listener = listener;
    return () => { sync.listener = null; };
  },
}));
vi.mock('@/components/field-work/geotag-camera', () => ({ GeotagCamera: () => <div data-testid="camera" /> }));

import { EvidenceUploadForm } from '@/components/field-work/evidence-upload-form';

describe('EvidenceUploadForm when the upload is queued offline', () => {
  const RealFormData = globalThis.FormData;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('FormData', class extends RealFormData {
      constructor(form?: HTMLFormElement) {
        super(form);
        form?.querySelectorAll<HTMLInputElement>('input[type="file"]').forEach((input) => {
          const picked = input.files?.[0];
          if (picked) this.set(input.name, picked);
        });
      }
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('tells the student the file is saved on the device and not uploaded yet', async () => {
    attach.mockResolvedValue(null);
    const onUploaded = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<EvidenceUploadForm visitId="v1" onUploaded={onUploaded} />);
    container.querySelector('form')?.setAttribute('novalidate', '');
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, new File(['x'], 'photo.png', { type: 'image/png' }));
    await user.click(screen.getByRole('button', { name: 'Attach evidence' }));
    await waitFor(() => expect(attach).toHaveBeenCalled());
    const note = await screen.findByText(/Saved photo\.png on this device\. It is not uploaded yet/);
    expect(note).toBeInTheDocument();
    expect(onUploaded).not.toHaveBeenCalled();
  });

  async function queueOne() {
    attach.mockResolvedValue(null);
    const user = userEvent.setup();
    const { container } = render(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    container.querySelector('form')?.setAttribute('novalidate', '');
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, new File(['x'], 'photo.png', { type: 'image/png' }));
    await user.click(screen.getByRole('button', { name: 'Attach evidence' }));
    await screen.findByText(/not uploaded yet/);
  }

  it('clears the notice once the queued file syncs for this visit', async () => {
    await queueOne();
    const queuedId = attach.mock.calls[0][3] as string;
    act(() => sync.listener?.({ kind: 'file', id: 'v1', fileIds: [queuedId] }));
    expect(screen.queryByText(/not uploaded yet/)).not.toBeInTheDocument();
  });

  it('keeps the notice when a different queued file of the same visit syncs, or another kind', async () => {
    await queueOne();
    act(() => sync.listener?.({ kind: 'file', id: 'v1', fileIds: ['some-other-file'] }));
    act(() => sync.listener?.({ kind: 'report' }));
    expect(screen.getByText(/not uploaded yet/)).toBeInTheDocument();
    const queuedId = attach.mock.calls[0][3] as string;
    act(() => sync.listener?.({ kind: 'file', id: 'v1', fileIds: [queuedId] }));
    expect(screen.queryByText(/not uploaded yet/)).not.toBeInTheDocument();
  });
});
