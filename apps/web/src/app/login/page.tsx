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
import { LogIn } from 'lucide-react';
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
      {/* Brand panel: hidden below lg. Decorative text only, so it carries no headings. */}
      <div className="hidden w-1/2 flex-col justify-between bg-[hsl(217_91%_28%)] p-12 text-white lg:flex">
        <div>
          <Image src="/images/christ-logo-white.png" alt="CHRIST (Deemed to be University)" width={300} height={100} priority className="h-auto w-72" />
        </div>

        <div>
          <p className="mb-4 text-3xl font-light tracking-tight">Service Learning<br />Management Platform</p>
          <p className="max-w-md text-lg">
            Bridging academic rigor with meaningful community service to foster holistic student development.
          </p>
        </div>
      </div>

      <div className="relative flex w-full flex-col items-center justify-center overflow-y-auto p-6 sm:p-8 lg:w-1/2">
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <ThemeToggle />
        </div>

        <div className="w-full max-w-md space-y-8">
          <div className="text-center lg:text-left">
            <div className="mb-5 flex justify-center lg:hidden"><BrandLogo priority className="w-44" /></div>
            <h1 className="text-h1 text-foreground">Welcome back</h1>
            <p className="mt-2 text-foreground-muted">Sign in to your university account</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-5">
            {error && <InlineAlert tone="danger">{error}</InlineAlert>}

            <Field label="University Email">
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
              {loading ? 'Authenticating...' : (<><LogIn className="h-4 w-4" aria-hidden="true" /> Sign In</>)}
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
