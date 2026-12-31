'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { BulkFacultyChoice, BulkGroupChoice, ClassRow, FacultyProfile } from '@/lib/api/types';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { InlineAlert } from '@/components/ui/alert';
import { bulkFacultySchema, bulkGroupSchema } from '@service-learning/validation';

const NEW = '__new__';

/** The one faculty and one group the whole batch is created with. */
export interface BatchChoice {
  faculty: BulkFacultyChoice;
  group: BulkGroupChoice;
}

interface Draft {
  facultyKey: string;
  facultyEmail: string;
  facultyName: string;
  groupKey: string;
  className: string;
  groupName: string;
}

const EMPTY: Draft = { facultyKey: '', facultyEmail: '', facultyName: '', groupKey: '', className: '', groupName: '' };

function toDraft(choice: BatchChoice | null): Draft {
  if (!choice) return EMPTY;
  const f = choice.faculty;
  const g = choice.group;
  return {
    facultyKey: 'facultyId' in f ? f.facultyId : NEW,
    facultyEmail: 'email' in f ? f.email : '',
    facultyName: 'name' in f ? f.name : '',
    groupKey: 'groupId' in g ? g.groupId : NEW,
    className: 'className' in g ? g.className : '',
    groupName: 'name' in g ? g.name : '',
  };
}

function choiceError(key: string, parsed: { success: boolean } | null, missing: string, invalid: string): string | undefined {
  if (!key) return missing;
  return parsed && !parsed.success ? invalid : undefined;
}

function toChoice(d: Draft): { choice?: BatchChoice; facultyError?: string; groupError?: string } {
  const faculty = d.facultyKey === NEW ? { email: d.facultyEmail.trim(), name: d.facultyName.trim() } : { facultyId: d.facultyKey };
  const group = d.groupKey === NEW ? { className: d.className.trim(), name: d.groupName.trim() } : { groupId: d.groupKey };
  const f = d.facultyKey ? bulkFacultySchema.safeParse(faculty) : null;
  const g = d.groupKey ? bulkGroupSchema.safeParse(group) : null;
  const facultyError = choiceError(d.facultyKey, f, 'Choose a faculty.', 'Enter a valid faculty email and a name.');
  const groupError = choiceError(d.groupKey, g, 'Choose a group.', 'Enter a class name and a group name.');
  if (facultyError || groupError) return { facultyError, groupError };
  return { choice: { faculty: faculty as BulkFacultyChoice, group: group as BulkGroupChoice } };
}

export interface BulkBatchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cycleId: string;
  /** What the confirm button does: a preview writes nothing; create saves. */
  action: 'preview' | 'create';
  /** The previous choice, so a retry does not ask again from scratch. */
  initial: BatchChoice | null;
  teamCount: number;
  onConfirm: (choice: BatchChoice) => void;
}

/** Asks for the single faculty and group applied to every team in the batch. */
export function BulkBatchDialog({ open, onOpenChange, cycleId, action, initial, teamCount, onConfirm }: Readonly<BulkBatchDialogProps>) {
  const [faculty, setFaculty] = useState<FacultyProfile[]>([]);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(toDraft(initial));
    setSubmitted(false);
    setLoadError(null);
    let live = true;
    Promise.all([api.getFaculty(), api.getClasses(cycleId)])
      .then(([f, c]) => {
        if (!live) return;
        setFaculty(f.faculty);
        setClasses(c.classes);
      })
      .catch((err: unknown) => {
        if (live) setLoadError(err instanceof Error ? `Could not load faculty and groups: ${err.message}` : 'Could not load faculty and groups.');
      });
    return () => { live = false; };
  }, [open, cycleId, initial]);

  // Opened from state, so Radix has no trigger to return focus to: remember the opener and refocus it on close.
  const openerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open && !openerRef.current && document.activeElement instanceof HTMLElement) openerRef.current = document.activeElement;
  }, [open]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const { choice, facultyError, groupError } = toChoice(draft);
  const groups = classes.flatMap((c) => c.groups.map((g) => ({ id: g.id, label: `${c.className} · ${g.name} (${g.studentCount})` })));

  const confirm = () => {
    setSubmitted(true);
    if (choice) onConfirm(choice);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Batch details"
        description={`All ${teamCount} ${teamCount === 1 ? 'team' : 'teams'} get this faculty and this group.`}
        size="md"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          const opener = openerRef.current;
          openerRef.current = null;
          if (opener?.isConnected) opener.focus();
        }}
      >
        <div className="space-y-5">
          {loadError && <InlineAlert tone="danger">{loadError}</InlineAlert>}

          <div className="space-y-3">
            <Field label="Faculty" error={submitted ? facultyError : undefined}>
              <Select value={draft.facultyKey} onChange={(e) => set({ facultyKey: e.target.value })}>
                <option value="">Select a faculty...</option>
                {faculty.filter((f) => f.status !== 'INACTIVE').map((f) => <option key={f.id} value={f.id}>{f.name}{f.department ? ` · ${f.department}` : ''}</option>)}
                <option value={NEW}>Create new faculty...</option>
              </Select>
            </Field>
            {draft.facultyKey === NEW && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Faculty email"><Input type="email" value={draft.facultyEmail} onChange={(e) => set({ facultyEmail: e.target.value })} autoComplete="off" /></Field>
                <Field label="Faculty name"><Input value={draft.facultyName} onChange={(e) => set({ facultyName: e.target.value })} autoComplete="off" /></Field>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <Field label="Group" error={submitted ? groupError : undefined}>
              <Select value={draft.groupKey} onChange={(e) => set({ groupKey: e.target.value })}>
                <option value="">Select a group...</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                <option value={NEW}>Create new group...</option>
              </Select>
            </Field>
            {draft.groupKey === NEW && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Class name"><Input value={draft.className} onChange={(e) => set({ className: e.target.value })} autoComplete="off" /></Field>
                <Field label="Group name"><Input value={draft.groupName} onChange={(e) => set({ groupName: e.target.value })} autoComplete="off" /></Field>
              </div>
            )}
            <p className="text-caption text-foreground-muted">New students join this group. Existing students keep the class and group they already have.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={confirm}>{action === 'preview' ? 'Preview teams' : 'Create teams'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
