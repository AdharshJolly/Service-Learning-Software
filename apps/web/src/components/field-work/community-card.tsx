"use client";

import { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Building2 } from 'lucide-react';
import { api, type Community } from '@/lib/api';

/** The project's community/NGO partner: read-only for everyone except where the API allows editing. */
export function CommunityCard({ projectId, community, canEdit, onSaved }: {
  projectId: string;
  community: Community | null;
  canEdit: boolean;
  onSaved: () => Promise<void> | void;
}) {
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
    <Card className="border-border shadow-sm">
      <CardHeader className="bg-secondary/20 pb-4 border-b border-border/50">
        <CardTitle className="text-lg flex items-center gap-2"><Building2 className="w-5 h-5 text-primary" />Community / NGO partner</CardTitle>
        <CardDescription>The organisation this project serves. Visits are recorded against it.</CardDescription>
      </CardHeader>
      <CardContent className="pt-6">
        {showForm ? (
          <form onSubmit={handle} className="space-y-4" aria-label="Community details">
            <div className="space-y-2">
              <Label htmlFor="community-name">Name</Label>
              <Input id="community-name" name="name" required maxLength={255} defaultValue={community?.name} disabled={busy} className="bg-background" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="community-contact">Contact details (optional)</Label>
              <Textarea id="community-contact" name="contactInfo" rows={2} maxLength={2000} defaultValue={community?.contactInfo ?? ''} disabled={busy} className="bg-background resize-none" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="community-location">Location (optional)</Label>
              <Input id="community-location" name="location" maxLength={500} defaultValue={community?.location ?? ''} disabled={busy} className="bg-background" />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save community'}</Button>
              {community && <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>}
            </div>
          </form>
        ) : community ? (
          <div className="space-y-3">
            <p className="font-semibold text-foreground" data-testid="community-name">{community.name}</p>
            {community.location && <p className="text-sm text-muted-foreground">{community.location}</p>}
            {community.contactInfo && <p className="text-sm text-foreground/80 whitespace-pre-wrap">{community.contactInfo}</p>}
            {canEdit && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Edit</Button>}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No community has been registered for this project yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
