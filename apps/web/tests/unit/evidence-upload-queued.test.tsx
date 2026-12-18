import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { attach } = vi.hoisted(() => ({ attach: vi.fn() }));

vi.mock('@/lib/offline-student', () => ({ attachEvidence: attach }));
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
});
