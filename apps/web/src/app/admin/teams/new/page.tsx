"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import type { Cycle, FacultyProfile } from '@/lib/api/types';
import { Section } from '@/components/layout/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { PageHeader } from '@/components/layout/page-header';

/** Creates an empty team. Students are added from the team page, where capacity and class are visible. */
export default function NewTeamPage() {
  const router = useRouter();
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [faculty, setFaculty] = useState<FacultyProfile[]>([]);
  const [name, setName] = useState('');
  const [cycleId, setCycleId] = useState('');
  const [currentName, setCurrentName] = useState('');
  const [facultyId, setFacultyId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getCycles().then((d) => { setCycles(d.cycles); setCurrentName(d.cycles.find((c) => c.id === d.currentCycleId)?.name ?? ''); }).catch(() => setError('Could not load cycles.'));
    api.getFaculty().then((d) => setFaculty(d.faculty)).catch(() => setError('Could not load faculty.'));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { team } = await api.createTeam({ name: name.trim(), ...(cycleId ? { cycleId } : {}), ...(facultyId ? { facultyId } : {}) });
      router.push(`/admin/teams/${team.id}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create the team');
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/teams')} className="-ml-3">
          Teams
        </Button>
      </div>
      <PageHeader title="Create team" />
      <form onSubmit={submit}>
        <Section title="Team details" description="Name, cycle and faculty">
          <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            <Field label="Team name">
              <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={255} />
            </Field>
            <Field label="Service learning cycle">
              <Select value={cycleId} onChange={(e) => setCycleId(e.target.value)}>
                <option value="">{currentName ? `Current cycle (${currentName})` : 'Current cycle'}</option>
                {cycles.filter((c) => c.status !== 'COMPLETED').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Faculty (optional)">
              <Select value={facultyId} onChange={(e) => setFacultyId(e.target.value)}>
                <option value="">None</option>
                {faculty.filter((f) => f.status !== 'INACTIVE').map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </Select>
            </Field>
          </div>
          {error && <InlineAlert tone="danger" className="mt-6">{error}</InlineAlert>}
          <div className="mt-6">
            <Button type="submit" loading={saving} disabled={!name.trim()}>Create team</Button>
          </div>
        </Section>
      </form>
    </div>
  );
}
