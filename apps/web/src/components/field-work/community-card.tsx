"use client";

import { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/ui/field';
import { InlineAlert } from '@/components/ui/alert';
import { Building2 } from 'lucide-react';
import { api, type Community } from '@/lib/api';

/** The project's community/NGO partner: read-only for everyone except where the API allows editing. */
export function CommunityCard({ projectId, community, canEdit, onSaved }: Readonly<{
  projectId: string;
  community: Community | null;
  canEdit: boolean;
  onSaved: () => Promise<void> | void;
}>) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handle(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api.upsertCommunity(projectId, {
        name: String(fd.get('name') ?? ''),
        contactInfo: String(fd.get('contactInfo') ?? ''),
        location: String(fd.get('location') ?? ''),
      });
      setEditing(false);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the community');
    } finally {
      setBusy(false);
    }
  }

  const showForm = canEdit && (editing || !community);
  return (
    <Card>
      <CardHeader className="border-b border-border">
        <CardTitle as="h2" className="flex items-center gap-2"><Building2 className="h-4 w-4 text-foreground-muted" aria-hidden="true" />Community / NGO partner</CardTitle>
        <CardDescription>The organisation this project serves. Visits are recorded against it.</CardDescription>
      </CardHeader>
      <CardContent className="pt-5">
        {showForm ? (
          <form onSubmit={handle} className="space-y-4" aria-label="Community details">
            <Field label="Name">
              <Input name="name" required maxLength={255} defaultValue={community?.name} disabled={busy} />
            </Field>
            <Field label="Contact details" optional>
              <Textarea name="contactInfo" rows={2} maxLength={2000} defaultValue={community?.contactInfo ?? ''} disabled={busy} />
            </Field>
            <Field label="Location" optional>
              <Input name="location" maxLength={500} defaultValue={community?.location ?? ''} disabled={busy} />
            </Field>
            {error && <InlineAlert tone="danger">{error}</InlineAlert>}
            <div className="flex gap-2">
              <Button type="submit" loading={busy}>{busy ? 'Saving...' : 'Save community'}</Button>
              {community && <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>}
            </div>
          </form>
        ) : (
          <CommunitySummary community={community} canEdit={canEdit} onEdit={() => setEditing(true)} />
        )}
      </CardContent>
    </Card>
  );
}

function CommunitySummary({ community, canEdit, onEdit }: Readonly<{ community: Community | null; canEdit: boolean; onEdit: () => void }>) {
  if (!community) {
    return <p className="text-sm text-foreground-muted">No community has been registered for this project yet.</p>;
  }
  return (
    <div className="space-y-3">
      <p className="text-h3 text-foreground" data-testid="community-name">{community.name}</p>
      {community.location && <p className="text-sm text-foreground-muted">{community.location}</p>}
      {community.contactInfo && <p className="whitespace-pre-wrap text-sm text-foreground">{community.contactInfo}</p>}
      {canEdit && <Button size="sm" variant="outline" onClick={onEdit}>Edit</Button>}
    </div>
  );
}
