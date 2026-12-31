import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockApi, MockApiError, push } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    MockApiError,
    push: vi.fn(),
    mockApi: {
      getMe: vi.fn(),
      getFieldVisit: vi.fn(),
      updateFieldVisit: vi.fn(),
      deleteEvidence: vi.fn(),
      uploadEvidence: vi.fn(),
      fetchEvidenceFile: vi.fn(),
    },
  };
});

const stableRouter = { push };
vi.mock('next/navigation', () => ({ useRouter: () => stableRouter, useParams: () => ({ id: 'v1' }) }));
vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
const { pending } = vi.hoisted(() => ({ pending: vi.fn() }));
vi.mock('@/lib/offline-student', async (orig) => ({
  ...(await orig<typeof import('@/lib/offline-student')>()),
  readPendingStudentVisits: pending,
}));
vi.mock('@/components/field-work/geotag-camera', () => ({
  GeotagCamera: () => <div data-testid="camera" />,
}));

import StudentVisitDetailPage from '@/app/student/visits/[id]/page';
import { EvidenceList, formatBytes } from '@/components/field-work/evidence-list';

function evidence(over: Record<string, unknown> = {}) {
  return {
    id: 'e1',
    type: 'PHOTO',
    fileName: 'door.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 2048,
    caption: 'The front door',
    capturedAt: '2026-03-01T09:00:00.000Z',
    latitude: 12.97,
    longitude: 77.59,
    locationSource: 'DEVICE',
    uploadedById: 'me',
    createdAt: '2026-03-01T11:00:00.000Z',
    ...over,
  };
}

function detail(over: Record<string, unknown> = {}, visitOver: Record<string, unknown> = {}) {
  return {
    visit: {
      id: 'v1',
      title: 'Baseline survey',
      purpose: 'Meet the villagers',
      outcome: null,
      visitedAt: '2026-03-01T10:00:00.000Z',
      createdAt: '2026-03-01T11:00:00.000Z',
      updatedAt: '2026-03-01T11:00:00.000Z',
      createdByName: 'Asha Rao',
      evidence: [],
      ...visitOver,
    },
    project: { id: 'p1', title: 'Digital Literacy', status: 'IN_PROGRESS' },
    community: { id: 'c1', name: 'Green Village' },
    canRecord: true,
    ...over,
  };
}

function setup(d: unknown = detail()) {
  mockApi.getMe.mockResolvedValue({ user: { profile: { id: 'me' } } });
  mockApi.getFieldVisit.mockResolvedValue(d);
}

beforeEach(() => {
  vi.clearAllMocks();
  pending.mockResolvedValue([]);
  window.location.hash = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('StudentVisitDetailPage', () => {
  it('shows how many files are saved on this device and not uploaded yet', async () => {
    pending.mockResolvedValue([{ id: 'other', projectId: 'p1', title: 'x', pendingPhotos: 9 }, { id: 'v1', projectId: 'p1', title: 'x', pendingPhotos: 2 }]);
    setup();
    render(<StudentVisitDetailPage />);
    expect(await screen.findByTestId('queued-uploads')).toHaveTextContent('2 files are saved on this device');
  });

  it('uses the singular for one queued file', async () => {
    pending.mockResolvedValue([{ id: 'v1', projectId: 'p1', title: 'x', pendingPhotos: 1 }]);
    setup();
    render(<StudentVisitDetailPage />);
    expect(await screen.findByTestId('queued-uploads')).toHaveTextContent('1 file is saved');
    expect(screen.getByTestId('queued-uploads')).not.toHaveTextContent('1 files');
  });

  it('refreshes the queued count when the tab becomes active again', async () => {
    pending.mockResolvedValue([]);
    setup();
    render(<StudentVisitDetailPage />);
    await screen.findByRole('heading', { name: 'Baseline survey', level: 1 });
    await waitFor(() => expect(pending).toHaveBeenCalled());
    expect(screen.queryByTestId('queued-uploads')).not.toBeInTheDocument();
    pending.mockResolvedValue([{ id: 'v1', projectId: 'p1', title: 'x', pendingPhotos: 3 }]);
    window.dispatchEvent(new Event('focus'));
    expect(await screen.findByTestId('queued-uploads')).toHaveTextContent('3 files are saved');
  });

  it('hides the notice when nothing is queued or the lookup fails', async () => {
    pending.mockRejectedValue(new Error('idb'));
    setup();
    render(<StudentVisitDetailPage />);
    await screen.findByRole('heading', { name: 'Baseline survey', level: 1 });
    await waitFor(() => expect(pending).toHaveBeenCalled());
    expect(screen.queryByTestId('queued-uploads')).not.toBeInTheDocument();
  });

  it('shows the visit, its community and the empty evidence list', async () => {
    setup();
    render(<StudentVisitDetailPage />);
    expect(await screen.findByRole('heading', { name: 'Baseline survey', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Meet the villagers')).toBeInTheDocument();
    expect(screen.getByText('None recorded.')).toBeInTheDocument();
    expect(screen.getByText('No evidence attached yet.')).toBeInTheDocument();
    expect(screen.getByText(/Recorded .* by Asha Rao/)).toBeInTheDocument();
    expect(screen.queryByText(/last edited/)).not.toBeInTheDocument();
    expect(mockApi.getFieldVisit).toHaveBeenCalledWith('v1');
  });

  it('mentions when the visit was edited and omits a missing author', async () => {
    setup(detail({ community: null }, { createdByName: null, outcome: 'Agreed a plan', updatedAt: '2026-03-02T08:00:00.000Z' }));
    render(<StudentVisitDetailPage />);
    expect(await screen.findByText('Agreed a plan')).toBeInTheDocument();
    expect(screen.getByText(/last edited/)).toBeInTheDocument();
    expect(screen.queryByText(/Recorded .* by /)).not.toBeInTheDocument();
  });

  it('shows a neutral message and returns to the list when the visit is denied', async () => {
    mockApi.getMe.mockResolvedValue({ user: { profile: null } });
    mockApi.getFieldVisit.mockRejectedValue(new MockApiError(403, 'forbidden'));
    const user = userEvent.setup();
    render(<StudentVisitDetailPage />);
    expect(await screen.findByText('Visit not available')).toBeInTheDocument();
    expect(screen.getByText('This visit is not available to you.')).toBeInTheDocument();
    await user.click(screen.getByRole('button'));
    expect(push).toHaveBeenCalledWith('/student/visits');
  });

  it('treats a 404 the same as a 403', async () => {
    mockApi.getMe.mockResolvedValue({ user: { profile: null } });
    mockApi.getFieldVisit.mockRejectedValue(new MockApiError(404, 'missing'));
    render(<StudentVisitDetailPage />);
    expect(await screen.findByText('This visit is not available to you.')).toBeInTheDocument();
  });

  it('retries after a generic load failure', async () => {
    mockApi.getMe.mockResolvedValue({ user: { profile: { id: 'me' } } });
    mockApi.getFieldVisit.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(detail());
    const user = userEvent.setup();
    render(<StudentVisitDetailPage />);
    expect(await screen.findByText('Failed to load the visit.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByRole('heading', { name: 'Baseline survey', level: 1 })).toBeInTheDocument();
  });

  it('explains a closed project and hides every editing control', async () => {
    setup(detail({ canRecord: false, project: { id: 'p1', title: 'DL', status: 'COMPLETED' } }, { evidence: [evidence()] }));
    render(<StudentVisitDetailPage />);
    expect(await screen.findByText(/This project is completed, so the visit and its evidence can no longer be changed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete door\.jpg/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Attach evidence' })).not.toBeInTheDocument();
  });

  it('edits the visit and shows the saved values without refetching', async () => {
    setup();
    const base = detail().visit;
    mockApi.updateFieldVisit.mockResolvedValue({ visit: { ...base, title: 'Follow-up', updatedAt: '2026-03-02T08:00:00.000Z', createdByName: undefined, evidence: undefined } });
    const user = userEvent.setup();
    render(<StudentVisitDetailPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const title = screen.getByLabelText(/Title/);
    await user.clear(title);
    await user.type(title, 'Follow-up');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockApi.updateFieldVisit).toHaveBeenCalledTimes(1));
    expect(mockApi.updateFieldVisit.mock.calls[0][0]).toBe('v1');
    expect(mockApi.updateFieldVisit.mock.calls[0][1]).toMatchObject({ title: 'Follow-up' });
    expect(await screen.findByRole('heading', { name: 'Follow-up', level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/last edited/)).toBeInTheDocument();
    // The bare PATCH row carries no author or evidence: what was on screen is kept.
    expect(screen.getByText(/Recorded .* by Asha Rao/)).toBeInTheDocument();
    expect(screen.getByText('No evidence attached yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(mockApi.getFieldVisit).toHaveBeenCalledTimes(1);
  });

  it('leaves edit mode on cancel without saving', async () => {
    setup();
    const user = userEvent.setup();
    render(<StudentVisitDetailPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(mockApi.updateFieldVisit).not.toHaveBeenCalled();
  });

  it('offers deletion only for evidence the student uploaded, then drops it locally', async () => {
    setup(detail({}, { evidence: [evidence(), evidence({ id: 'e2', fileName: 'other.jpg', uploadedById: 'someone-else' })] }));
    mockApi.deleteEvidence.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<StudentVisitDetailPage />);
    await user.click(await screen.findByRole('button', { name: 'Delete door.jpg' }));
    expect(screen.queryByRole('button', { name: 'Delete other.jpg' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(mockApi.deleteEvidence).toHaveBeenCalledWith('e1'));
    await waitFor(() => expect(screen.queryByText('door.jpg')).not.toBeInTheDocument());
    expect(screen.getByText('other.jpg')).toBeInTheDocument();
    expect(mockApi.getFieldVisit).toHaveBeenCalledTimes(1);
  });

  it('focuses the evidence section when opened with its hash', async () => {
    window.location.hash = '#evidence-heading';
    setup();
    render(<StudentVisitDetailPage />);
    await screen.findByRole('heading', { name: 'Baseline survey', level: 1 });
    await waitFor(() => expect(document.getElementById('visit-evidence')).toHaveFocus());
  });

  it('focuses the evidence section when the hash changes later', async () => {
    setup();
    render(<StudentVisitDetailPage />);
    await screen.findByRole('heading', { name: 'Baseline survey', level: 1 });
    expect(document.getElementById('visit-evidence')).not.toHaveFocus();
    window.location.hash = '#evidence-heading';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(document.getElementById('visit-evidence')).toHaveFocus());
  });
});

describe('EvidenceList', () => {
  const noop = async () => {};

  it('formats sizes in B, KB and MB', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  it('describes documents, manual locations and missing optional fields', () => {
    render(
      <EvidenceList
        evidence={[evidence({ id: 'd1', type: 'DOCUMENT', fileName: 'notes.pdf', mimeType: 'application/pdf', caption: null, capturedAt: null, latitude: null, longitude: null }),
          evidence({ id: 'm1', fileName: 'map.png', mimeType: 'image/png', locationSource: 'MANUAL' })] as never}
      />,
    );
    expect(screen.getByText(/Document · 2\.0 KB/)).toBeInTheDocument();
    expect(screen.getByText(/entered manually/)).toBeInTheDocument();
    expect(screen.getAllByText(/Reported location/)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Download/ })).toHaveLength(2);
  });

  it('previews an image and releases the object URL on unmount', async () => {
    const create = vi.fn(() => 'blob:preview');
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    mockApi.fetchEvidenceFile.mockResolvedValue(new Blob(['x']));
    const user = userEvent.setup();
    const { unmount } = render(<EvidenceList evidence={[evidence()] as never} />);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const img = await screen.findByRole('img', { name: 'The front door' });
    expect(img).toHaveAttribute('src', 'blob:preview');
    expect(screen.queryByRole('button', { name: 'Preview' })).not.toBeInTheDocument();
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:preview');
  });

  it('downloads a file through a temporary link', async () => {
    const create = vi.fn(() => 'blob:download');
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mockApi.fetchEvidenceFile.mockResolvedValue(new Blob(['x']));
    const user = userEvent.setup();
    render(<EvidenceList evidence={[evidence()] as never} />);
    await user.click(screen.getByRole('button', { name: /Download/ }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(revoke).toHaveBeenCalledWith('blob:download');
    click.mockRestore();
  });

  it('shows the error message when a preview fails, with a generic fallback', async () => {
    mockApi.fetchEvidenceFile.mockRejectedValueOnce(new Error('File missing')).mockRejectedValueOnce('nope');
    const user = userEvent.setup();
    render(<EvidenceList evidence={[evidence()] as never} />);
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('File missing')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  it('can cancel the delete confirmation and surfaces a failed delete', async () => {
    const onDelete = vi.fn().mockRejectedValue(new Error('Cannot delete'));
    const user = userEvent.setup();
    render(<EvidenceList evidence={[evidence()] as never} canDelete={() => true} onDelete={onDelete} />);
    await user.click(screen.getByRole('button', { name: 'Delete door.jpg' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Delete door.jpg' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete door.jpg' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(await screen.findByText('Cannot delete')).toBeInTheDocument();
    expect(onDelete).toHaveBeenCalledWith('e1');
  });

  it('hides deletion when no handler is given', () => {
    render(<EvidenceList evidence={[evidence()] as never} canDelete={() => true} />);
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
    void noop;
  });
});
