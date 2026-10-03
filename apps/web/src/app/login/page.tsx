"use client";

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { LogIn, AlertCircle } from 'lucide-react';
import { ThemeToggle } from '@/components/theme-toggle';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const res = await apiClient.api.auth.login.$post({
        json: { email, password }
      });
      
      const data = await res.json();
      
      if (!res.ok) {
        setError((data as any).error || 'Invalid email or password.');
        return;
      }

      if ('user' in data) {
        if (data.user.role === 'ADMIN') router.push('/admin/dashboard');
        else if (data.user.role === 'FACULTY') router.push('/faculty/dashboard');
        else router.push('/student/dashboard');
      }
    } catch (err) {
      setError('An unexpected error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex bg-background">
      {/* Left side - Branding (Hidden on mobile) */}
      <div className="hidden lg:flex flex-col justify-between w-1/2 bg-primary text-primary-foreground p-12">
        <div>
          <div className="w-12 h-12 bg-primary-foreground rounded flex items-center justify-center text-primary font-bold text-2xl shadow-sm mb-6">
            C
          </div>
          <h1 className="text-4xl font-bold tracking-tight mb-2">CHRIST</h1>
          <h2 className="text-xl font-medium text-primary-foreground/80">(Deemed to be University)</h2>
        </div>
        
        <div>
          <h3 className="text-3xl font-light tracking-tight mb-4">Service Learning<br/>Management Platform</h3>
          <p className="text-primary-foreground/70 text-lg max-w-md font-medium">
            Bridging academic rigor with meaningful community service to foster holistic student development.
          </p>
        </div>
      </div>

      {/* Right side - Authentication */}
      <div className="w-full lg:w-1/2 flex flex-col items-center justify-center relative p-8">
        <div className="absolute top-6 right-6">
          <ThemeToggle />
        </div>

        <div className="w-full max-w-md space-y-8">
          <div className="text-center lg:text-left">
            <h2 className="text-3xl font-semibold tracking-tight text-foreground">Welcome back</h2>
            <p className="text-muted-foreground mt-2 font-medium">Sign in to your university account</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-6 mt-8">
            {error && (
              <div className="bg-destructive/10 border border-destructive/20 text-destructive p-4 rounded-lg text-sm flex items-start space-x-3">
                <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
                <span className="font-medium leading-relaxed">{error}</span>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="email" className="text-foreground/80">University Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="name@christuniversity.in"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                disabled={loading}
                autoComplete="email"
                className="h-12 bg-background"
              />
            </div>
            
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password" className="text-foreground/80">Password</Label>
              </div>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                disabled={loading}
                autoComplete="current-password"
                className="h-12 bg-background"
              />
            </div>

            <Button
              type="submit"
              disabled={loading}
              className="w-full h-12 text-base font-medium shadow-sm"
            >
              {loading ? (
                <div className="flex items-center space-x-2">
                  <div className="w-4 h-4 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin" />
                  <span>Authenticating...</span>
                </div>
              ) : (
                <div className="flex items-center space-x-2">
                  <LogIn className="w-5 h-5" />
                  <span>Sign In</span>
                </div>
              )}
            </Button>
          </form>
          
          <div className="text-center lg:text-left mt-8">
            <p className="text-xs text-muted-foreground leading-relaxed">
              By signing in, you agree to the University&apos;s Acceptable Use Policy for digital platforms.
              Unauthorized access is prohibited.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
