"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import type { Cycle, FacultyProfile } from '@/lib/api/types';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';

/** Creates an empty team. Students are added from the team page, where capacity and class are visible. */
export default function NewTeamPage() {
  const router = useRouter();
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [faculty, setFaculty] = useState<FacultyProfile[]>([]);
  const [name, setName] = useState('');
  const [cycleId, setCycleId] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getCycles().then((d) => setCycles(d.cycles)).catch(() => setError('Could not load cycles.'));
    api.getFaculty().then((d) => setFaculty(d.faculty)).catch(() => setError('Could not load faculty.'));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { team } = await api.createTeam({ name: name.trim(), cycleId, ...(facultyId ? { facultyId } : {}) });
      router.push(`/admin/teams/${team.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create the team');
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/teams')} className="-ml-3">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Teams
        </Button>
      </div>
      <PageHeader title="Create team" description="Create the team first, then add students from its page." />
      <form onSubmit={submit}>
        <Card>
          <CardContent className="space-y-5 p-6">
            <Field label="Team name">
              <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={255} />
            </Field>
            <Field label="Service learning cycle">
              <Select value={cycleId} onChange={(e) => setCycleId(e.target.value)} required>
                <option value="">Select a cycle...</option>
                {cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Faculty (optional)">
              <Select value={facultyId} onChange={(e) => setFacultyId(e.target.value)}>
                <option value="">None</option>
                {faculty.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </Select>
            </Field>
            {error && <InlineAlert tone="danger">{error}</InlineAlert>}
            <Button type="submit" loading={saving} disabled={!name.trim() || !cycleId} className="w-full">Create team</Button>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}
