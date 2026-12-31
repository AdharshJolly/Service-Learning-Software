import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('next/image', () => ({ default: () => null }));

import LoginPage from '@/app/login/page';

const reply = (status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: 'no' }), { status, headers });

async function signIn(loginReply: Response) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/api/auth/login') ? loginReply : reply(401))));
  render(<LoginPage />);
  await userEvent.type(screen.getByLabelText(/email/i), 'a@example.test');
  await userEvent.type(screen.getByLabelText(/^password/i, { selector: 'input' }), 'pw');
  await userEvent.click(screen.getByRole('button', { name: /sign in|log in/i }));
}

describe('login errors', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['240', 'Too many sign-in attempts. Try again in 4 minutes.'],
    ['61', 'Too many sign-in attempts. Try again in 2 minutes.'],
    ['30', 'Too many sign-in attempts. Try again in 30 seconds.'],
  ])('shows the retry time for Retry-After %s', async (seconds, message) => {
    await signIn(reply(429, { 'Retry-After': seconds }));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('still asks the user to wait when the header is missing', async () => {
    await signIn(reply(429));
    expect(await screen.findByText('Too many sign-in attempts. Try again in a few minutes.')).toBeInTheDocument();
  });
});
