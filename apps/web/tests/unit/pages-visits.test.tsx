import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockApi, MockApiError } = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    MockApiError,
    mockApi: {
      getMe: vi.fn(),
      getTeam: vi.fn(),
      getFieldVisits: vi.fn(),
      createFieldVisit: vi.fn(),
      upsertCommunity: vi.fn(),
      uploadEvidence: vi.fn(),
    },
  };
});

vi.mock('@/lib/api', () => ({ api: mockApi, ApiError: MockApiError }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock('@/components/field-work/geotag-camera', () => ({
  GeotagCamera: ({ onBack }: { onBack: () => void }) => (
    <div data-testid="camera"><button type="button" onClick={onBack}>Close camera</button></div>
  ),
}));

import StudentVisitsPage from '@/app/student/visits/page';
import { CommunityCard } from '@/components/field-work/community-card';
import { EvidenceUploadForm } from '@/components/field-work/evidence-upload-form';
import { toLocalInput, VisitForm } from '@/components/field-work/visit-form';

const community = { id: 'c1', name: 'Green Village', contactInfo: 'Ravi 555', location: 'Ward 4' };

function visit(over: Record<string, unknown> = {}) {
  return {
    id: 'v1',
    projectId: 'p1',
    title: 'Baseline survey',
    purpose: 'Meet the villagers',
    outcome: null,
    visitedAt: '2026-03-01T10:00:00.000Z',
    createdByName: 'Asha Rao',
    evidence: [],
    ...over,
  };
}

function team(over: Record<string, unknown> = {}, project: Record<string, unknown> | null = {}) {
  return {
    id: 't1',
    name: 'Team Alpha',
    project: project === null ? null : { id: 'p1', title: 'Digital Literacy', status: 'IN_PROGRESS', ...project },
    community,
    fieldWork: { canRecordVisits: true, canEditCommunity: true },
    ...over,
  };
}

function load(detail: unknown, visits: unknown[] = []) {
  mockApi.getMe.mockResolvedValue({ user: { id: 'stu1', teamId: 't1' } });
  mockApi.getTeam.mockResolvedValue(detail);
  mockApi.getFieldVisits.mockResolvedValue({ visits });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('StudentVisitsPage', () => {
  it('asks a student with no team to talk to their coordinator', async () => {
    mockApi.getMe.mockResolvedValue({ user: { id: 'stu1', teamId: null } });
    render(<StudentVisitsPage />);
    expect(await screen.findByText('No team yet')).toBeInTheDocument();
  });

  it('asks for a project first when the team has none', async () => {
    load(team({}, null));
    render(<StudentVisitsPage />);
    expect(await screen.findByText('Propose a project first')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the dashboard' })).toHaveAttribute('href', '/student/dashboard');
  });

  it('shows a load error and retries', async () => {
    mockApi.getMe.mockRejectedValueOnce(new MockApiError(500, 'Server down'));
    const user = userEvent.setup();
    render(<StudentVisitsPage />);
    expect(await screen.findByText('Server down')).toBeInTheDocument();
    load(team());
    await user.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByText('Project: Digital Literacy')).toBeInTheDocument();
  });

  it('falls back to a generic message for unknown errors', async () => {
    mockApi.getMe.mockRejectedValueOnce(new Error('boom'));
    render(<StudentVisitsPage />);
    expect(await screen.findByText('Failed to load field visits.')).toBeInTheDocument();
  });

  it('lists past visits with evidence counts', async () => {
    load(team(), [visit({ evidence: [{ id: 'e1' }] }), visit({ id: 'v2', title: 'Follow up', createdByName: null })]);
    render(<StudentVisitsPage />);
    expect(await screen.findByText('Baseline survey')).toBeInTheDocument();
    expect(screen.getByText('1 evidence file')).toBeInTheDocument();
    expect(screen.getByText('0 evidence files')).toBeInTheDocument();
    expect(screen.getAllByTestId('visit-card')[0]).toHaveAttribute('href', '/student/visits/v1');
    expect(screen.getByText('2 visits recorded, newest first')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record another visit' })).toBeInTheDocument();
  });

  it('opens the form from "Record another visit" and cancels it', async () => {
    load(team(), [visit()]);
    const user = userEvent.setup();
    render(<StudentVisitsPage />);
    await user.click(await screen.findByRole('button', { name: 'Record another visit' }));
    expect(screen.getByRole('form', { name: 'Record field visit' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Record another visit' })).toBeInTheDocument();
  });

  it('records a visit then offers evidence upload', async () => {
    load(team(), []);
    mockApi.createFieldVisit.mockResolvedValue({ visit: visit({ id: 'v9', title: 'New visit' }) });
    const user = userEvent.setup();
    render(<StudentVisitsPage />);
    expect(await screen.findByText('No visits yet')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Title/), 'New visit');
    await user.type(screen.getByLabelText(/Purpose/), 'Survey the area');
    await user.click(screen.getByRole('button', { name: 'Record visit' }));
    await waitFor(() => expect(mockApi.createFieldVisit).toHaveBeenCalledWith('p1', expect.objectContaining({ title: 'New visit', purpose: 'Survey the area' })));
    expect(await screen.findByText('Visit saved. Attach a photo or document')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add later' }));
    expect(await screen.findByText('1 visit recorded, newest first')).toBeInTheDocument();
  });

  it('explains why recording is blocked when the project has not started', async () => {
    load(team({ fieldWork: { canRecordVisits: false, canEditCommunity: false } }, { status: 'APPROVED' }));
    render(<StudentVisitsPage />);
    expect(await screen.findByText(/once faculty has started the project/)).toBeInTheDocument();
  });

  it('explains blocking when no community is registered', async () => {
    load(team({ community: null, fieldWork: { canRecordVisits: false, canEditCommunity: false } }));
    render(<StudentVisitsPage />);
    expect(await screen.findByText(/Register your community/)).toBeInTheDocument();
  });

  it('explains blocking for a completed project', async () => {
    load(team({ fieldWork: { canRecordVisits: false, canEditCommunity: false } }, { status: 'COMPLETED' }));
    render(<StudentVisitsPage />);
    expect(await screen.findByText(/visit record is closed/)).toBeInTheDocument();
  });

  it('treats a missing fieldWork block as read-only', async () => {
    load(team({ fieldWork: undefined }));
    render(<StudentVisitsPage />);
    expect(await screen.findByText('Project: Digital Literacy')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Record field visit' })).not.toBeInTheDocument();
  });
});

describe('VisitForm', () => {
  it('chooses a date before local time and saves midnight without a zone suffix', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const initial = visit({ visitedAt: new Date(2020, 5, 12, 16, 20).toISOString() });
    render(<VisitForm initial={initial as never} submitLabel="Save" onSubmit={onSubmit} />);
    const trigger = screen.getByLabelText('Date and time of visit');
    expect(trigger).toHaveTextContent('12 Jun 2020 at 4:20 PM');
    await user.click(trigger);
    expect(screen.queryByRole('group', { name: 'Select hour' })).toBeNull();
    await user.click(screen.getByText('15'));
    await user.click(screen.getByRole('button', { name: 'hour 12' }));
    await user.click(screen.getByRole('button', { name: 'minute 05' }));
    await user.click(screen.getByRole('button', { name: 'AM' }));
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(trigger).toHaveTextContent(/^15 Jun 2020 at 12:05 AM$/);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ visitedAt: new Date(2020, 5, 15, 0, 5).toISOString() }));
  });

  it('formats a Date for datetime-local inputs', () => {
    expect(toLocalInput(new Date(2026, 0, 5, 7, 3))).toBe('2026-01-05T07:03');
  });

  it('shows the error a failed submit throws', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('Nope'));
    const user = userEvent.setup();
    render(<VisitForm submitLabel="Save" onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Title/), 'T');
    await user.type(screen.getByLabelText(/Purpose/), 'P');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Nope')).toBeInTheDocument();
  });

  it('uses a generic message for non-Error rejections', async () => {
    const onSubmit = vi.fn().mockRejectedValue('x');
    const user = userEvent.setup();
    render(<VisitForm submitLabel="Save" onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Title/), 'T');
    await user.type(screen.getByLabelText(/Purpose/), 'P');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Could not save the visit')).toBeInTheDocument();
  });

  it('prefills when editing and keeps the values after saving', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<VisitForm initial={visit({ outcome: 'Agreed' }) as never} submitLabel="Update" onSubmit={onSubmit} onCancel={() => undefined} />);
    expect(screen.getByRole('form', { name: 'Edit field visit' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Title/)).toHaveValue('Baseline survey');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Baseline survey', outcome: 'Agreed' })));
    expect(screen.getByLabelText(/Title/)).toHaveValue('Baseline survey');
  });
});

describe('CommunityCard', () => {
  it('shows the saved partner and lets an editor change it', async () => {
    mockApi.upsertCommunity.mockResolvedValue({});
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(<CommunityCard projectId="p1" community={community} canEdit onSaved={onSaved} />);
    expect(screen.getByTestId('community-name')).toHaveTextContent('Green Village');
    expect(screen.getByText('Ward 4')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const name = screen.getByLabelText(/Name/);
    await user.clear(name);
    await user.type(name, 'Blue Village');
    await user.click(screen.getByRole('button', { name: 'Save community' }));
    await waitFor(() => expect(mockApi.upsertCommunity).toHaveBeenCalledWith('p1', expect.objectContaining({ name: 'Blue Village' })));
    expect(onSaved).toHaveBeenCalled();
  });

  it('cancels editing', async () => {
    const user = userEvent.setup();
    render(<CommunityCard projectId="p1" community={community} canEdit onSaved={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('community-name')).toBeInTheDocument();
  });

  it('shows the form straight away when none exists, and surfaces save errors', async () => {
    mockApi.upsertCommunity.mockRejectedValue(new Error('Denied'));
    const user = userEvent.setup();
    render(<CommunityCard projectId="p1" community={null} canEdit onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText(/Name/), 'X');
    await user.click(screen.getByRole('button', { name: 'Save community' }));
    expect(await screen.findByText('Denied')).toBeInTheDocument();
  });

  it('uses a generic error for non-Error rejections', async () => {
    mockApi.upsertCommunity.mockRejectedValue('x');
    const user = userEvent.setup();
    render(<CommunityCard projectId="p1" community={null} canEdit onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText(/Name/), 'X');
    await user.click(screen.getByRole('button', { name: 'Save community' }));
    expect(await screen.findByText('Could not save the community')).toBeInTheDocument();
  });

  it('is read-only for non-editors', () => {
    const { rerender } = render(<CommunityCard projectId="p1" community={null} canEdit={false} onSaved={vi.fn()} />);
    expect(screen.getByText(/No community has been registered/)).toBeInTheDocument();
    rerender(<CommunityCard projectId="p1" community={{ ...community, contactInfo: null, location: null }} canEdit={false} onSaved={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });
});

function renderForm(ui: React.ReactElement) {
  const result = render(ui);
  // jsdom validates the required file input against its own value, not the user-event override.
  result.container.querySelector('form')?.setAttribute('novalidate', '');
  return result;
}
describe('EvidenceUploadForm', () => {
  const png = () => new File(['x'], 'photo.png', { type: 'image/png' });
  const evidence = { id: 'e1', fileName: 'photo.png' };

  // jsdom's FormData ignores files that user-event attaches via a property override, so read them back.
  const RealFormData = globalThis.FormData;
  beforeEach(() => {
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
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uploads a file with a caption and coordinates', async () => {
    mockApi.uploadEvidence.mockResolvedValue({ evidence });
    const onUploaded = vi.fn();
    const user = userEvent.setup();
    const { container } = renderForm(<EvidenceUploadForm visitId="v1" onUploaded={onUploaded} onAddLater={vi.fn()} />);
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, png());
    await user.type(screen.getByLabelText(/Caption/), 'A caption');
    await user.type(screen.getByLabelText('Latitude'), '12.5');
    await user.type(screen.getByLabelText('Longitude'), '77.5');
    await user.click(screen.getByRole('button', { name: 'Attach evidence' }));
    await waitFor(() => expect(mockApi.uploadEvidence).toHaveBeenCalledWith('v1', expect.any(File), expect.objectContaining({
      caption: 'A caption', latitude: 12.5, longitude: 77.5, locationSource: 'MANUAL',
    })));
    expect(onUploaded).toHaveBeenCalledWith(evidence);
    expect(await screen.findByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('requires both coordinates or neither', async () => {
    const user = userEvent.setup();
    const { container } = renderForm(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, png());
    await user.type(screen.getByLabelText('Latitude'), '12.5');
    await user.click(screen.getByRole('button', { name: 'Attach evidence' }));
    expect(await screen.findByText('Enter both coordinates or leave both empty.')).toBeInTheDocument();
    expect(mockApi.uploadEvidence).not.toHaveBeenCalled();
  });

  it('shows an upload failure', async () => {
    mockApi.uploadEvidence.mockRejectedValue(new Error('Too big'));
    const user = userEvent.setup();
    const { container } = renderForm(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, png());
    await user.click(screen.getByRole('button', { name: 'Attach evidence' }));
    expect(await screen.findByText('Too big')).toBeInTheDocument();
  });

  it('keeps the chosen file and caption after a connection failure and retries them', async () => {
    mockApi.uploadEvidence.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ evidence });
    const onUploaded = vi.fn();
    const user = userEvent.setup();
    renderForm(<EvidenceUploadForm visitId="v1" onUploaded={onUploaded} />);
    const file = png();
    await user.upload(screen.getByLabelText('File'), file);
    await user.type(screen.getByLabelText(/Caption/), 'Field notes');
    await user.click(screen.getByRole('button', { name: 'Attach evidence' }));
    expect(await screen.findByText(/Your file and details are still selected/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Caption/)).toHaveValue('Field notes');
    await user.click(screen.getByRole('button', { name: 'Retry upload' }));
    expect(await screen.findByText('Uploaded photo.png.')).toBeInTheDocument();
    expect(mockApi.uploadEvidence).toHaveBeenLastCalledWith('v1', file, expect.objectContaining({ caption: 'Field notes' }));
    expect(onUploaded).toHaveBeenCalledTimes(1);
  });

  it('uses a generic message for a non-Error failure', async () => {
    mockApi.uploadEvidence.mockRejectedValue('x');
    const user = userEvent.setup();
    const { container } = renderForm(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, png());
    await user.click(screen.getByRole('button', { name: 'Attach evidence' }));
    expect(await screen.findByText('Upload failed')).toBeInTheDocument();
  });

  it('rejects a wrong file type without calling the API', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { container } = renderForm(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, new File(['x'], 'a.txt', { type: 'text/plain' }));
    await user.click(screen.getByRole('button', { name: 'Attach evidence' }));
    expect(await screen.findByText(/files are accepted/)).toBeInTheDocument();
    expect(mockApi.uploadEvidence).not.toHaveBeenCalled();
  });

  it('rejects an oversized file', async () => {
    const user = userEvent.setup();
    const big = new File([new Uint8Array(6 * 1024 * 1024)], 'big.png', { type: 'image/png' });
    const { container } = renderForm(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, big);
    await user.click(screen.getByRole('button', { name: 'Attach evidence' }));
    expect(await screen.findByText(/Photos and PDFs can be up to 5 MB/)).toBeInTheDocument();
  });

  it('fills coordinates from the device location', async () => {
    const getCurrentPosition = vi.fn((ok: (p: unknown) => void) => ok({ coords: { latitude: 1.5, longitude: 2.5 } }));
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
    const user = userEvent.setup();
    render(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(screen.getByLabelText('Latitude')).toHaveValue('1.500000');
    expect(screen.getByLabelText('Longitude')).toHaveValue('2.500000');
  });

  it('reports a location failure', async () => {
    const getCurrentPosition = vi.fn((_ok: unknown, fail: () => void) => fail());
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
    const user = userEvent.setup();
    render(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(await screen.findByText(/Could not get your location/)).toBeInTheDocument();
  });

  it('reports a browser without geolocation', async () => {
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
    const user = userEvent.setup();
    render(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(await screen.findByText(/does not support location lookup/)).toBeInTheDocument();
  });

  it('opens and closes the camera', async () => {
    const user = userEvent.setup();
    render(<EvidenceUploadForm visitId="v1" onUploaded={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /Add geotag photo/ }));
    expect(screen.getByTestId('camera')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close camera' }));
    expect(screen.queryByTestId('camera')).not.toBeInTheDocument();
  });
});
