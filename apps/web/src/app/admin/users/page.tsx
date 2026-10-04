"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, type AdminUser } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { StatusBadge } from '@/components/ui/status-badge';

/** Account state management. The API decides what is allowed; this page only surfaces its answers. */
export default function AdminUsersPage() {
  const router = useRouter();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setError('');
    try {
      setUsers((await api.getUsers()).users);
    } catch (e: unknown) {
      setError(e instanceof ApiError ? e.message : 'Failed to load accounts.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  async function change(user: AdminUser, status: 'ACTIVE' | 'INACTIVE') {
    setBusyId(user.id);
    setNotice('');
    try {
      await api.setUserStatus(user.id, { status });
      setNotice(`${user.email} is now ${status === 'ACTIVE' ? 'active' : 'deactivated'}.`);
    } catch (e: unknown) {
      setNotice(e instanceof ApiError ? e.message : 'Could not change the account state.');
    } finally {
      setBusyId(null);
      await load();
    }
  }

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!users) return <LoadingState message="Loading accounts..." />;

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      <div className="mb-2">
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/dashboard')} className="-ml-3 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader title="Accounts" description="Deactivate or reactivate user accounts. Deactivation signs the user out immediately and keeps all of their records." />
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      <Card className="border-border shadow-sm">
        <CardContent className="p-0 divide-y divide-border/60">
          {users.map((u) => (
            <div key={u.id} data-testid={`user-row-${u.email}`} className="p-5 flex items-center justify-between gap-4">
              <div>
                <p className="font-semibold text-foreground text-sm tracking-tight">{u.name ?? u.email}</p>
                <p className="text-xs text-muted-foreground mt-1">{u.email} · {u.role}</p>
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={u.status === 'ACTIVE' ? 'ACTIVE' : 'PENDING'} showIcon={false} />
                <span className="sr-only">{u.status}</span>
                {u.status === 'ACTIVE' ? (
                  <Button variant="outline" size="sm" disabled={busyId === u.id} onClick={() => change(u, 'INACTIVE')}>
                    Deactivate
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" disabled={busyId === u.id} onClick={() => change(u, 'ACTIVE')}>
                    Reactivate
                  </Button>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
