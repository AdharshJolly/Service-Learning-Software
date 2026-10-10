"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, type AdminUser } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { InlineAlert } from '@/components/ui/alert';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/data/table';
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
    <div className="space-y-8">
      <div>
        <Button variant="ghost" size="sm" onClick={() => router.push('/admin/dashboard')} className="-ml-3">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Dashboard
        </Button>
      </div>
      <PageHeader title="Accounts" description="Deactivate or reactivate user accounts. Deactivation signs the user out immediately and keeps all of their records." />
      {notice && <InlineAlert tone="info">{notice}</InlineAlert>}
      <Card>
        <CardContent className="p-0">
          <Table label="Accounts">
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id} data-testid={`user-row-${u.email}`}>
                  <TableCell>
                    <p className="text-sm font-semibold text-foreground">{u.name ?? u.email}</p>
                    <p className="mt-1 text-caption text-foreground-muted">{u.email}</p>
                  </TableCell>
                  <TableCell>{u.role}</TableCell>
                  <TableCell>
                    <StatusBadge status={u.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE'} showIcon={false} />
                    <span className="sr-only">{u.status}</span>
                  </TableCell>
                  <TableCell className="text-right">
                    {u.status === 'ACTIVE' ? (
                      <Button variant="outline" size="sm" disabled={busyId === u.id} onClick={() => change(u, 'INACTIVE')}>
                        Deactivate
                      </Button>
                    ) : (
                      <Button variant="outline" size="sm" disabled={busyId === u.id} onClick={() => change(u, 'ACTIVE')}>
                        Reactivate
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
