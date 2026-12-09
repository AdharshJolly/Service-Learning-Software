"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type AdminUser, type AdminUserPage, type AccountLinkResult } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { CreateUserDialog } from '@/components/users/create-user-dialog';
import { AccountLinkNotice } from '@/components/users/account-link-notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/data/table';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { ConfirmDialog } from '@/components/ui/dialog';
import { useListQuery } from '@/hooks/use-list-query';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

const PAGE_SIZES = [10, 25, 50, 100];
const ROLES = ['STUDENT', 'FACULTY', 'ADMIN'];
const STATUSES = ['ACTIVE', 'INACTIVE'];

/** A filter value from the URL, or '' when it is not one of the allowed options. */
const allowedOrEmpty = (value: string | null, allowed: readonly string[]) => (value !== null && allowed.includes(value) ? value : '');

function UserRow({ user: u, busy, onLink, onDeactivate, onReactivate, onDelete }: Readonly<{
  user: AdminUser;
  busy: boolean;
  onLink: (user: AdminUser, kind: 'invite' | 'reset') => void;
  onDeactivate: (user: AdminUser) => void;
  onReactivate: (user: AdminUser) => void;
  onDelete: (user: AdminUser) => void;
}>) {
  const active = u.status === 'ACTIVE';
  const who = u.name ?? u.email;
  return (
    <TableRow data-testid={`user-row-${u.email}`}>
      <TableCell>
        <p className="text-sm font-semibold text-foreground">{who}</p>
        {u.name && <p className="mt-1 text-caption text-foreground-muted">{u.email}</p>}
      </TableCell>
      <TableCell>{u.role.charAt(0) + u.role.slice(1).toLowerCase()}</TableCell>
      <TableCell>
        <StatusBadge status={active ? 'ACTIVE' : 'INACTIVE'} showIcon={false} />
        <span className="sr-only">{u.status}</span>
        {u.invited && <Badge variant="warning" className="ml-2">Invited</Badge>}
      </TableCell>
      <TableCell className="space-x-1 text-right">
        {active && (
          <Button variant="ghost" size="sm" disabled={busy} aria-label={`${u.invited ? 'Resend invite to' : 'Reset password for'} ${who}`} onClick={() => onLink(u, u.invited ? 'invite' : 'reset')}>
            {u.invited ? 'Resend invite' : 'Reset password'}
          </Button>
        )}
        {active ? (
          <Button variant="ghost" size="sm" disabled={busy} aria-label={`Deactivate ${who}`} onClick={() => onDeactivate(u)}>
            Deactivate
          </Button>
        ) : (
          <Button variant="ghost" size="sm" disabled={busy} aria-label={`Reactivate ${who}`} onClick={() => onReactivate(u)}>
            Reactivate
          </Button>
        )}
        <Button variant="ghost" size="sm" disabled={busy} aria-label={`Delete ${who}`} onClick={() => onDelete(u)}>
          Delete
        </Button>
      </TableCell>
    </TableRow>
  );
}

/** Account management built for large user bases: server-side search, filters and pagination. */
export default function AdminUsersPage() {
  const { query, page, pageSize, updateQuery } = useListQuery(PAGE_SIZES, 25);
  const search = query.get('q') ?? '';
  const role = allowedOrEmpty(query.get('role'), ROLES);
  const status = allowedOrEmpty(query.get('status'), STATUSES);
  const debouncedSearch = useDebouncedValue(search.trim(), 300);

  const [result, setResult] = useState<AdminUserPage | null>(null);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deactivating, setDeactivating] = useState<AdminUser | null>(null);
  const [deleting, setDeleting] = useState<AdminUser | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [linkResult, setLinkResult] = useState<{ who: string; kind: 'invite' | 'reset'; res: AccountLinkResult } | null>(null);
  const requestSeq = useRef(0);
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    loadingRef.current = true;
    setFetching(true);
    setError('');
    try {
      const res = await api.getUsers({ q: debouncedSearch, role, status, page, pageSize });
      if (seq !== requestSeq.current) return; // a newer request superseded this one
      setResult(res);
      if (res.page !== page) updateQuery({ page: String(res.page) }, true); // the last page shrank
    } catch (e: unknown) {
      if (seq !== requestSeq.current) return;
      setError(e instanceof ApiError ? e.message : 'Failed to load accounts.');
    } finally {
      if (seq === requestSeq.current) {
        loadingRef.current = false;
        setFetching(false);
      }
    }
  }, [debouncedSearch, role, status, page, pageSize, updateQuery]);

  // A status change finishes later; it must use the filter and load of that moment, not of the click.
  const loadRef = useRef(load);
  loadRef.current = load;
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => { load(); }, [load]);

  async function change(user: AdminUser, next: 'ACTIVE' | 'INACTIVE') {
    setBusyId(user.id);
    setNotice('');
    try {
      await api.setUserStatus(user.id, { status: next });
      const filter = statusRef.current;
      if ((filter && filter !== next) || loadingRef.current) {
        // The row left the filtered list (counts and page boundaries change), or an older list
        // request is still in flight and would overwrite the change: ask the server for the page.
        await loadRef.current();
      } else {
        setResult((cur) => cur && { ...cur, users: cur.users.map((u) => (u.id === user.id ? { ...u, status: next } : u)) });
      }
      setNotice(`${user.email} is now ${next === 'ACTIVE' ? 'active' : 'deactivated'}.`);
    } catch (e: unknown) {
      setNotice(e instanceof ApiError ? e.message : 'Could not change the account state.');
    } finally {
      setBusyId(null);
    }
  }

  async function removeUser() {
    const user = deleting;
    if (!user) return;
    setBusyId(user.id);
    setDeleteError('');
    try {
      await api.deleteUser(user.id);
      setDeleting(null);
      setNotice(`${user.email} was deleted.`);
      await loadRef.current();
    } catch (e: unknown) {
      setDeleteError(e instanceof ApiError ? e.message : 'Could not delete the account.');
    } finally {
      setBusyId(null);
    }
  }

  async function sendLink(user: AdminUser, kind: 'invite' | 'reset') {
    setBusyId(user.id);
    setNotice('');
    setLinkResult(null);
    try {
      const res = kind === 'invite' ? await api.resendInvite(user.id) : await api.resetUserPassword(user.id);
      setLinkResult({ who: user.email, kind, res });
    } catch (e: unknown) {
      setNotice(e instanceof ApiError ? e.message : 'Could not send the link.');
    } finally {
      setBusyId(null);
    }
  }

  const filtered = Boolean(debouncedSearch || role || status);
  const clearFilters = () => updateQuery({ q: '', role: '', status: '' });

  if (error && !result) return <ErrorState message={error} onRetry={load} />;
  if (!result) return <LoadingState message="Loading accounts..." />;

  const { users, total, totalPages } = result;
  const from = total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const to = Math.min(total, result.page * result.pageSize);

  return (
    <div className="space-y-6">
      <PageHeader title="Accounts" description="Deactivation signs the user out immediately and keeps all of their records. Delete works only for accounts with no recorded work.">
        <Button onClick={() => setCreateOpen(true)}>Create user</Button>
      </PageHeader>
      <CreateUserDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={load} />

      <div role="search" className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground-muted" aria-hidden="true" />
          <Input
            type="search"
            aria-label="Search accounts"
            placeholder="Search by name or email"
            value={search}
            maxLength={100}
            onChange={(e) => updateQuery({ q: e.target.value })}
            className="pl-9"
          />
        </div>
        <Select aria-label="Filter by role" value={role} onChange={(e) => updateQuery({ role: e.target.value })} className="md:w-40">
          <option value="">All roles</option>
          <option value="STUDENT">Students</option>
          <option value="FACULTY">Faculty</option>
          <option value="ADMIN">Admins</option>
        </Select>
        <Select aria-label="Filter by status" value={status} onChange={(e) => updateQuery({ status: e.target.value })} className="md:w-40">
          <option value="">Any status</option>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Deactivated</option>
        </Select>
        {search || role || status ? (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            <X className="h-4 w-4" aria-hidden="true" />
            Clear
          </Button>
        ) : null}
      </div>

      {linkResult && <AccountLinkNotice who={linkResult.who} emailSent={linkResult.res.emailSent} emailError={linkResult.res.emailError} link={linkResult.res.link} kind={linkResult.kind} />}
      {notice && <InlineAlert tone="info">{notice}</InlineAlert>}
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}

      <div>
          {users.length === 0 ? (
            <EmptyState
              title={filtered ? 'No matching accounts' : 'No accounts yet'}
              description={filtered ? 'Try a different search or clear the filters.' : 'Create the first account to invite someone.'}
              action={filtered ? undefined : <Button onClick={() => setCreateOpen(true)}>Create user</Button>}
            />
          ) : (
            <div className={fetching ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={fetching}>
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
                    <UserRow key={u.id} user={u} busy={busyId === u.id} onLink={sendLink} onDeactivate={setDeactivating} onReactivate={(user) => change(user, 'ACTIVE')} onDelete={(user) => { setDeleteError(''); setDeleting(user); }} />
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
      </div>

      <nav aria-label="Pagination" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-foreground-muted" aria-live="polite">
          {total === 0 ? '0 accounts' : `Showing ${from}–${to} of ${total.toLocaleString()} accounts`}
        </p>
        <div className="flex items-center gap-3">
          <Select aria-label="Rows per page" value={String(pageSize)} onChange={(e) => updateQuery({ pageSize: e.target.value })} className="w-32">
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} / page</option>)}
          </Select>
          <Button variant="outline" size="sm" disabled={result.page <= 1 || fetching} onClick={() => updateQuery({ page: String(result.page - 1) }, true)} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <span className="text-sm text-foreground-muted">Page {result.page} of {totalPages}</span>
          <Button variant="outline" size="sm" disabled={result.page >= totalPages || fetching} onClick={() => updateQuery({ page: String(result.page + 1) }, true)} aria-label="Next page">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </nav>

      <ConfirmDialog
        open={deactivating !== null}
        onOpenChange={(o) => { if (!o && busyId === null) setDeactivating(null); }}
        title={`Deactivate ${deactivating?.name ?? deactivating?.email ?? 'account'}?`}
        description="They are signed out and cannot sign in until you reactivate the account."
        confirmLabel="Deactivate account"
        destructive
        loading={busyId !== null}
        onConfirm={async () => {
          const u = deactivating;
          if (!u) return;
          await change(u, 'INACTIVE');
          setDeactivating(null);
        }}
      />

      <ConfirmDialog
        open={deleting !== null}
        // A request in flight owns the dialog; closing it would let that result land on another account's dialog.
        onOpenChange={(o) => { if (!o && busyId === null) { setDeleting(null); setDeleteError(''); } }}
        title={`Delete ${deleting?.name ?? deleting?.email ?? 'account'}?`}
        description="This permanently removes the account. It only works for accounts with no recorded work; otherwise deactivate it instead."
        confirmLabel="Delete account"
        destructive
        loading={busyId !== null}
        error={deleteError || undefined}
        onConfirm={removeUser}
      />

    </div>
  );
}
