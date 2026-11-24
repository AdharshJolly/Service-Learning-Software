"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { BrandLogo } from '@/components/brand-logo';
import { api, ApiError } from '@/lib/api';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/theme-toggle';
import { dashboardFor } from '@/lib/routes';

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
      router.push(dashboardFor(user.role));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError('Invalid email or password.');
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
      <div className="hidden w-[52%] flex-col justify-between overflow-hidden bg-rail p-14 text-rail-foreground lg:flex">
        <Image src="/images/christ-logo-white.png" alt="CHRIST (Deemed to be University)" width={300} height={100} priority className="h-auto w-56" />

        <div>
          <p className="max-w-[16ch] text-[3.5rem] font-medium leading-[1.02] tracking-[-0.035em]">
            Service learning, from team to final report.
          </p>
          <p className="mt-6 max-w-[44ch] text-base text-rail-muted">
            Form teams, get projects approved, log hours and submit reports in one place.
          </p>
        </div>

        <div aria-hidden="true" className="max-w-xl rounded-xl border border-rail-border p-6">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium">Team Aarogya</span>
            <span className="rounded-md bg-[hsl(140_55%_52%/0.16)] px-2 py-0.5 text-caption font-medium text-[hsl(140_60%_72%)]">In progress</span>
          </div>
          <ol className="mt-5 grid grid-cols-4 gap-2">
            {['Team formed', 'Project approved', 'Hours logged', 'Report'].map((step, i) => (
              <li key={step}>
                <span className={`block h-1.5 rounded-full ${i < 3 ? 'bg-[hsl(140_55%_52%)]' : 'bg-white/20'}`} />
                <span className={`mt-2 block text-caption ${i < 3 ? 'text-rail-foreground' : 'text-rail-muted'}`}>{step}</span>
              </li>
            ))}
          </ol>
          <p className="mt-5 font-mono text-data-md font-medium">
            42<span className="text-rail-muted"> / 60 hours</span>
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
            {error && <InlineAlert tone="danger">{error}</InlineAlert>}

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
              <Input
                type="password"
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
