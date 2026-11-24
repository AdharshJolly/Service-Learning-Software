"use client";

import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { LoadingState, ErrorState } from '@/components/ui/states';

/** Global team size limits. The minimum only flags small teams; the maximum blocks additions. */
export default function AdminSettingsPage() {
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const load = () => {
    setLoadError('');
    api.getSettings()
      .then((s) => { setMin(String(s.minTeamSize)); setMax(String(s.maxTeamSize)); setLoaded(true); })
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : 'Failed to load settings.'));
  };
  useEffect(load, []);

  const minN = Number(min);
  const maxN = Number(max);
  const valid = Number.isInteger(minN) && Number.isInteger(maxN) && minN >= 1 && maxN <= 50 && minN <= maxN;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setSaved(false);
    try {
      const s = await api.updateSettings({ minTeamSize: minN, maxTeamSize: maxN });
      setMin(String(s.minTeamSize)); setMax(String(s.maxTeamSize)); setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the settings.');
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <ErrorState message={loadError} onRetry={load} />;
  if (!loaded) return <LoadingState message="Loading settings..." />;

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Team size limits apply to every cycle." />
      <Card>
        <CardContent>
          <form onSubmit={save} className="max-w-md space-y-4">
            {error && <InlineAlert tone="danger">{error}</InlineAlert>}
            {saved && <InlineAlert tone="success">Settings saved.</InlineAlert>}
            <Field label="Minimum team size" description="Teams below this show an Incomplete badge. Nothing is blocked.">
              <Input type="number" min={1} max={50} value={min} onChange={(e) => { setMin(e.target.value); setSaved(false); }} required />
            </Field>
            <Field label="Maximum team size" description="Adding a student to a full team is refused.">
              <Input type="number" min={1} max={50} value={max} onChange={(e) => { setMax(e.target.value); setSaved(false); }} required />
            </Field>
            <InlineAlert tone="info">Teams already outside the range are flagged, not changed. Nobody is removed when you lower the maximum.</InlineAlert>
            <Button type="submit" loading={busy} disabled={!valid}>Save settings</Button>
            {!valid && <p className="text-caption text-foreground-muted">Use whole numbers from 1 to 50, with the minimum no larger than the maximum.</p>}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
