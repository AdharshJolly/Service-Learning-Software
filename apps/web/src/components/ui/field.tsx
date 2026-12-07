'use client';

import * as React from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Label } from '@/components/ui/label';

interface FieldContextValue {
  id: string;
  descriptionId: string;
  errorId: string;
  hasDescription: boolean;
  hasError: boolean;
}

const FieldContext = React.createContext<FieldContextValue | null>(null);

export interface FieldControlProps {
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

/** Props a control receives from its surrounding Field (empty outside one). */
export function useFieldControl(): FieldControlProps {
  const ctx = React.useContext(FieldContext);
  if (!ctx) return {};
  const describedBy = [ctx.hasDescription ? ctx.descriptionId : null, ctx.hasError ? ctx.errorId : null].filter(Boolean).join(' ');
  return {
    id: ctx.id,
    'aria-describedby': describedBy || undefined,
    'aria-invalid': ctx.hasError ? true : undefined,
  };
}

export interface FieldProps extends React.HTMLAttributes<HTMLDivElement> {
  label: React.ReactNode;
  /** Controls without a visible "(optional)" marker are required. */
  optional?: boolean;
  description?: React.ReactNode;
  error?: React.ReactNode;
  children: React.ReactNode;
}

/** Wraps one control with a visible label, description and error, wiring ids and aria-* automatically. */
export function Field({ label, optional, description, error, className, children, ...props }: Readonly<FieldProps>) {
  const uid = React.useId();
  const ctx: FieldContextValue = {
    id: `${uid}-control`,
    descriptionId: `${uid}-description`,
    errorId: `${uid}-error`,
    hasDescription: Boolean(description),
    hasError: Boolean(error),
  };
  return (
    <FieldContext.Provider value={ctx}>
      <div className={cn('flex flex-col gap-2', className)} {...props}>
        <Label htmlFor={ctx.id}>
          {label}
          {optional ? <> <span className="font-normal text-foreground-muted">(optional)</span></> : null}
        </Label>
        {children}
        {description ? (
          <p id={ctx.descriptionId} className="text-caption text-foreground-muted">
            {description}
          </p>
        ) : null}
        {error ? (
          <p id={ctx.errorId} className="flex items-start gap-1.5 text-caption text-danger-text">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0 text-danger-icon" aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}

export interface FieldGroupProps extends React.FieldsetHTMLAttributes<HTMLFieldSetElement> {
  legend: React.ReactNode;
  description?: React.ReactNode;
  error?: React.ReactNode;
}

/** fieldset + legend for radios, checkboxes, date ranges and location pairs. */
export function FieldGroup({ legend, description, error, className, children, ...props }: Readonly<FieldGroupProps>) {
  const uid = React.useId();
  return (
    <fieldset
      className={cn('flex min-w-0 flex-col gap-2', className)}
      aria-describedby={[description ? `${uid}-d` : null, error ? `${uid}-e` : null].filter(Boolean).join(' ') || undefined}
      {...props}
    >
      <legend className="mb-1 text-sm font-medium leading-5 text-foreground">{legend}</legend>
      {children}
      {description ? <p id={`${uid}-d`} className="text-caption text-foreground-muted">{description}</p> : null}
      {error ? (
        <p id={`${uid}-e`} className="flex items-start gap-1.5 text-caption text-danger-text">
          <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0 text-danger-icon" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </fieldset>
  );
}
