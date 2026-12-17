"use client";

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { BrandLogo } from '@/components/brand-logo';
import { api, ApiError } from '@/lib/api';
import { PasswordInput } from '@/components/ui/password-input';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme-toggle';
import { dashboardFor } from '@/lib/routes';

const MIN_LENGTH = 8;

interface Props {
  title: string;
  intro: string;
  submitLabel: string;
  submit: (body: { token: string; password: string }) => ReturnType<typeof api.acceptInvite>;
}

function Form({ title, intro, submitLabel, submit }: Readonly<Props>) {
  const router = useRouter();
  const token = useSearchParams().get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < MIN_LENGTH) return setError(`Use at least ${MIN_LENGTH} characters.`);
    if (password !== confirm) return setError('The two passwords do not match.');
    setLoading(true);
    try {
      const { user } = await submit({ token, password });
      router.replace(dashboardFor(user.role));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 400
        ? 'This link is invalid or has expired. Ask an administrator for a new one.'
        : 'Something went wrong. Please try again.');
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-background p-6">
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6"><ThemeToggle /></div>
      <div className="w-full max-w-md space-y-8">
        <div>
          <div className="mb-5"><BrandLogo priority className="w-44" /></div>
          <h1 className="text-h1 text-foreground">{title}</h1>
          <p className="mt-2 text-foreground-muted">{intro}</p>
        </div>
        {!token ? (
          <InlineAlert tone="danger">This link is missing its token. Open the link from your email again.</InlineAlert>
        ) : (
          <form onSubmit={onSubmit} className="space-y-5">
            {error && <InlineAlert tone="danger">{error}</InlineAlert>}
            <Field label="New password" description={`At least ${MIN_LENGTH} characters.`}>
              <PasswordInput fieldName="new password" value={password} onChange={(e) => setPassword(e.target.value)} required disabled={loading} autoComplete="new-password" minLength={MIN_LENGTH} />
            </Field>
            <Field label="Confirm password">
              <PasswordInput fieldName="password confirmation" value={confirm} onChange={(e) => setConfirm(e.target.value)} required disabled={loading} autoComplete="new-password" />
            </Field>
            <Button type="submit" loading={loading} className="w-full">{submitLabel}</Button>
          </form>
        )}
      </div>
    </div>
  );
}

/** Shared by /accept-invite and /reset-password: set a password with a single-use token, then land on the dashboard. */
export function SetPasswordScreen(props: Readonly<Props>) {
  return <Suspense fallback={null}><Form {...props} /></Suspense>;
}
