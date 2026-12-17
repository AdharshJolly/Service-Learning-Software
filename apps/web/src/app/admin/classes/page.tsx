"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type ClassRow, type Cycle, type FacultyProfile } from '@/lib/api';
import { PageHeader } from '@/components/layout/page-header';
import { Section } from '@/components/layout/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { LoadingState, ErrorState } from '@/components/ui/states';
import { EmptyState } from '@/components/ui/empty-state';
import { ConfirmDialog } from '@/components/ui/dialog';
import { X } from 'lucide-react';

const msg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** Classes of a cycle: groups, student-to-group placement, and which faculty handle a class or specific groups. */
export default function AdminClassesPage() {
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [faculty, setFaculty] = useState<FacultyProfile[]>([]);
  const [cycleId, setCycleId] = useState('');
  const [classes, setClasses] = useState<ClassRow[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteGroup, setDeleteGroup] = useState<{ id: string; name: string } | null>(null);
  const [newGroup, setNewGroup] = useState<Record<string, string>>({});
  const [pickFaculty, setPickFaculty] = useState<Record<string, string>>({});

  useEffect(() => {
    Promise.all([api.getCycles(), api.getFaculty()])
      .then(([c, f]) => { setCycles(c.cycles); setFaculty(f.faculty); setCycleId(c.currentCycleId ?? c.cycles[0]?.id ?? ''); if (!c.cycles.length) setClasses([]); })
      .catch((e) => setError(msg(e, 'Failed to load.')));
  }, []);

  // The cycle on screen now. A response for another cycle (the admin switched while it was in flight) is dropped.
  const cycleRef = useRef(cycleId);
  cycleRef.current = cycleId;

  // Each load takes a generation; a save bumps it so a load that started before the save cannot overwrite the patched rows.
  const loadGen = useRef(0);
  const loadPending = useRef(false);

  const load = useCallback(async () => {
    if (!cycleId) return;
    const gen = ++loadGen.current;
    loadPending.current = true;
    try {
      const res = await api.getClasses(cycleId);
      if (gen !== loadGen.current || cycleRef.current !== cycleId) return;
      setClasses(res.classes); setError('');
    }
    catch (e) { if (gen === loadGen.current && cycleRef.current === cycleId) setError(msg(e, 'Failed to load classes.')); }
    finally { if (gen === loadGen.current) loadPending.current = false; }
  }, [cycleId]);
  useEffect(() => { load(); }, [load]);

  /** Runs a mutation. With `apply`, patches the loaded classes from the response; without it, reloads (needed when the server makes ids). */
  async function act<T>(fn: () => Promise<T>, ok: string, apply?: (res: T, cur: ClassRow[]) => ClassRow[]) {
    const startedFor = cycleId;
    setBusy(true); setNotice(''); setError('');
    try {
      const res = await fn();
      if (cycleRef.current !== startedFor) return; // saved, but the page now shows another cycle: its own load is current
      setNotice(ok);
      // A load still in flight was read before this save: drop it, and re-read afterwards so nothing is lost.
      const hadPendingLoad = loadPending.current;
      loadGen.current++;
      if (apply) {
        setClasses((cur) => (cur ? apply(res, cur) : cur));
        if (hadPendingLoad) await load();
      } else await load();
    }
    catch (e) { if (cycleRef.current === startedFor) setError(msg(e, 'That did not work.')); }
    finally { setBusy(false); }
  }

  const addGroup = (className: string, name: string) =>
    act(() => api.createClassGroup({ cycleId, className, name }), `Created group ${name}.`, ({ group }, cur) =>
      cur.map((c) => (c.className === className ? { ...c, groups: [...c.groups, { id: group.id, name: group.name, studentCount: 0 }] } : c)));

  /** Mirrors the FKs: the group's students lose the group (set null) and its faculty allotments go (cascade). */
  const removeGroup = (id: string, name: string) =>
    act(() => api.deleteClassGroup(id), `Deleted group ${name}.`, (_res, cur) =>
      cur.map((c) => ({
        ...c,
        groups: c.groups.filter((g) => g.id !== id),
        faculty: c.faculty.filter((f) => f.groupId !== id),
        students: c.students.map((s) => (s.groupId === id ? { ...s, groupId: null } : s)),
      })));

  const placeStudent = (studentId: string, groupId: string | null, name: string) =>
    act(() => api.setStudentGroup(studentId, groupId), `Updated ${name}.`, (res, cur) =>
      cur.map((c) => {
        const prev = c.students.find((s) => s.id === res.studentId);
        if (!prev) return c;
        const delta = (gid: string) => (gid === res.groupId ? 1 : 0) - (gid === prev.groupId ? 1 : 0);
        return {
          ...c,
          groups: c.groups.map((g) => ({ ...g, studentCount: g.studentCount + delta(g.id) })),
          students: c.students.map((s) => (s.id === res.studentId ? { ...s, groupId: res.groupId } : s)),
        };
      }));

  /** Current allotments of a faculty in this cycle, rebuilt from the loaded classes, then changed by `edit`. */
  const reassign = (facultyId: string, edit: (cur: { className: string; groupId: string | null }[]) => { className: string; groupId: string | null }[], ok: string) => {
    const cur = (classes ?? []).flatMap((c) => c.faculty.filter((f) => f.facultyId === facultyId).map((f) => ({ className: c.className, groupId: f.groupId })));
    return act(() => api.setFacultyClassAssignments({ cycleId, facultyId, assignments: edit(cur) }), ok);
  };

  const removeAllotment = (f: { facultyId: string; groupId: string | null; name: string }, className: string) =>
    reassign(f.facultyId, (cur) => cur.filter((a) => !(a.className === className && a.groupId === f.groupId)), `Removed ${f.name}.`);

  if (error && classes === null) return <ErrorState message={error} onRetry={load} />;
  if (classes === null) return <LoadingState message="Loading classes..." />;

  return (
    <div className="space-y-8">
      <PageHeader title="Classes" description="Group students inside a class and decide which faculty handle each class or group.">
        <Select aria-label="Cycle" value={cycleId} onChange={(e) => setCycleId(e.target.value)} className="w-56">
          {cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </PageHeader>
      {notice && <InlineAlert tone="success">{notice}</InlineAlert>}
      {error && <InlineAlert tone="danger">{error}</InlineAlert>}

      {classes.length === 0 ? (
        <EmptyState title="No classes yet" description="Classes appear once students with a class are placed in teams of this cycle. Create teams in bulk to add students." />
      ) : classes.map((cls, i) => (
        <Section key={cls.className} title={cls.className} description={`${cls.studentCount} ${cls.studentCount === 1 ? 'student' : 'students'}`} className={i > 0 ? 'border-t border-border pt-8' : undefined}>
          <div className="grid gap-x-12 gap-y-8 xl:grid-cols-2">
            <div className="space-y-8">
            <section aria-label={`Groups in ${cls.className}`} className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Groups</h3>
              <div className="flex flex-wrap gap-2">
                {cls.groups.length === 0 && <p className="text-sm text-foreground-muted">No groups. Groups are optional.</p>}
                {cls.groups.map((g) => (
                  <Badge key={g.id} variant="info">
                    {g.name}, {g.studentCount}
                    <button type="button" className="ml-2 inline-flex h-6 w-6 items-center justify-center rounded-full align-middle hover:bg-info/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus" aria-label={`Delete group ${g.name}`} disabled={busy} onClick={() => setDeleteGroup(g)}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>
                  </Badge>
                ))}
              </div>
              <form className="flex gap-2" onSubmit={(e) => {
                e.preventDefault();
                const name = (newGroup[cls.className] ?? '').trim();
                if (name) void addGroup(cls.className, name).then(() => setNewGroup((s) => ({ ...s, [cls.className]: '' })));
              }}>
                <Input aria-label={`New group in ${cls.className}`} placeholder="New group name" maxLength={100} value={newGroup[cls.className] ?? ''} onChange={(e) => setNewGroup((s) => ({ ...s, [cls.className]: e.target.value }))} />
                <Button type="submit" variant="outline" disabled={busy}>Add group</Button>
              </form>
            </section>

            <section aria-label={`Faculty for ${cls.className}`} className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Faculty</h3>
              {cls.faculty.length === 0 && <p className="text-sm text-foreground-muted">No faculty allotted yet.</p>}
              <ul className="space-y-2">
                {cls.faculty.map((f) => (
                  <li key={f.assignmentId} className="flex items-center justify-between gap-3 text-sm">
                    <span>{f.name}, {f.groupId ? `Group ${cls.groups.find((g) => g.id === f.groupId)?.name ?? ''}` : 'Whole class'}</span>
                    <Button size="sm" variant="outline" disabled={busy}
                      aria-label={`Remove ${f.name} from ${cls.className}`}
                      onClick={() => removeAllotment(f, cls.className)}>Remove</Button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Select aria-label={`Faculty to allot to ${cls.className}`} value={pickFaculty[cls.className] ?? ''} onChange={(e) => setPickFaculty((s) => ({ ...s, [cls.className]: e.target.value }))} className="w-56">
                  <option value="">Choose faculty</option>
                  {faculty.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </Select>
                <Button variant="outline" disabled={busy || !pickFaculty[cls.className]}
                  onClick={() => reassign(pickFaculty[cls.className]!, (cur) => [...cur, { className: cls.className, groupId: null }], 'Allotted the whole class.')}>Whole class</Button>
                {cls.groups.map((g) => (
                  <Button key={g.id} variant="outline" disabled={busy || !pickFaculty[cls.className]}
                    onClick={() => reassign(pickFaculty[cls.className]!, (cur) => [...cur, { className: cls.className, groupId: g.id }], `Allotted group ${g.name}.`)}>Group {g.name}</Button>
                ))}
              </div>
            </section>

            </div>
            <section aria-label={`Students in ${cls.className}`} className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">Students</h3>
              <ul className="divide-y divide-border">
                {cls.students.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span>{s.name} <span className="text-foreground-muted">{s.rollNumber}, {s.teamName}</span></span>
                    <Select aria-label={`Group for ${s.name}`} value={s.groupId ?? ''} disabled={busy || cls.groups.length === 0} className="w-40"
                      onChange={(e) => placeStudent(s.id, e.target.value || null, s.name)}>
                      <option value="">No group</option>
                      {cls.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </Select>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </Section>
      ))}
      <ConfirmDialog
        open={deleteGroup !== null}
        onOpenChange={(o) => { if (!o) setDeleteGroup(null); }}
        title={`Delete group ${deleteGroup?.name ?? ''}?`}
        description="Students in this group stay in the class but lose the group. Faculty allotted to the group lose that allotment."
        confirmLabel="Delete group"
        destructive
        loading={busy}
        onConfirm={async () => {
          const g = deleteGroup;
          if (!g) return;
          await removeGroup(g.id, g.name);
          setDeleteGroup(null);
        }}
      />
    </div>
  );
}
