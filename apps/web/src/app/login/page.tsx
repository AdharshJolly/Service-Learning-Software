"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { BrandLogo } from '@/components/brand-logo';
import { api, ApiError } from '@/lib/api';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme-toggle';
import { dashboardFor } from '@/lib/routes';
import { checkOfflineOwner } from '@/lib/offline-student';

function retryIn(seconds: number | undefined): string {
  if (!seconds) return 'in a few minutes';
  if (seconds < 60) return `in ${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `in ${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // UX only: if the API reports an existing session, skip the login form.
  useEffect(() => {
    api.getMe().then(({ user }) => router.replace(dashboardFor(user.role))).catch(() => undefined);
  }, [router]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const { user } = await api.login({ email, password });
      // A different account must not inherit the previous student's pending uploads.
      checkOfflineOwner(user);
      router.push(dashboardFor(user.role));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError('Invalid email or password.');
      } else if (err instanceof ApiError && err.status === 429) {
        setError(`Too many sign-in attempts. Try again ${retryIn(err.retryAfterSeconds)}.`);
      } else {
        setError('An unexpected error occurred. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex bg-background">
      {/* Brand panel: hidden below lg. Decorative, so it carries no headings. */}
      <div className="hidden w-[52%] flex-col justify-between overflow-hidden bg-[hsl(222_62%_20%)] p-14 text-white lg:flex">
        <Image src="/images/christ-logo-white.png" alt="CHRIST (Deemed to be University)" width={300} height={100} priority className="h-auto w-56" />

        <div>
          <span aria-hidden="true" className="mb-8 block h-1 w-14 rounded-full bg-[hsl(42_92%_52%)]" />
          <p className="max-w-[16ch] font-display text-[3.5rem] font-semibold leading-[1.05] tracking-tight">
            Service learning, from team to final report.
          </p>
          <p className="mt-6 max-w-[44ch] text-base text-white/75">
            Form teams, get projects approved, record field visits and submit reports in one place.
          </p>
        </div>
      </div>

      <div className="relative flex w-full flex-col items-center justify-center overflow-y-auto p-6 sm:p-8 lg:w-[48%]">
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <ThemeToggle />
        </div>

        <div className="w-full max-w-md space-y-8">
          <div className="text-center lg:text-left">
            <div className="mb-5 flex justify-center lg:hidden"><BrandLogo priority className="w-44" /></div>
            <h1 className="text-h1 text-foreground">Sign in</h1>
            <p className="mt-2 text-foreground-muted">Use your university account</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-5">
            <div role="alert">{error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}</div>

            <Field label="University email">
              <Input
                type="email"
                placeholder="name@christuniversity.in"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
                autoComplete="email"
              />
            </Field>

            <Field label="Password">
              <PasswordInput
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={loading}
                autoComplete="current-password"
              />
            </Field>

            <Button type="submit" loading={loading} className="w-full">
              {loading ? 'Signing in...' : 'Sign in'}
            </Button>
          </form>

          <p className="text-center text-caption text-foreground-muted lg:text-left">
            By signing in, you agree to the University&apos;s Acceptable Use Policy for digital platforms.
            Unauthorized access is prohibited.
          </p>
        </div>
      </div>
    </div>
  );
}
