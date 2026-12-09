'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

export interface DialogContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  /** Visible title. Required: it names the dialog. */
  title: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg';
  hideClose?: boolean;
}

/**
 * Modal: focus is trapped and returned to the trigger, Escape and scrim close it, background is inert.
 * Below 640px it docks to the bottom as a sheet. No blur, no shadow beyond elevation-3.
 */
const DialogContent = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Content>, DialogContentProps>(
  ({ title, description, size = 'md', hideClose, className, children, ...props }, ref) => (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[hsl(var(--overlay))]" />
      <DialogPrimitive.Content
        ref={ref}
        {...(description ? {} : { 'aria-describedby': undefined })}
        className={cn(
          'fixed z-50 flex max-h-[90vh] w-full flex-col overflow-hidden border border-border bg-surface-raised text-foreground shadow-elev-3',
          'max-sm:inset-x-0 max-sm:bottom-0 max-sm:rounded-t-xl',
          'sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl',
          { 'sm:max-w-sm': size === 'sm', 'sm:max-w-md': size === 'md', 'sm:max-w-2xl': size === 'lg' },
          className
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border p-4 sm:px-5">
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-h3 text-foreground">{title}</DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-1 text-sm text-foreground-muted">{description}</DialogPrimitive.Description>
            ) : null}
          </div>
          {hideClose ? null : (
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close" className="-mr-2 -mt-1 shrink-0">
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </DialogPrimitive.Close>
          )}
        </div>
        <div className="overflow-y-auto p-4 sm:p-5">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
);
DialogContent.displayName = 'DialogContent';

function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)} {...props} />;
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  /** Shown inside the dialog when the confirmed action failed, so the reason is not hidden behind the overlay. */
  error?: string;
  onConfirm: () => void | Promise<void>;
}

/** Names the consequence, uses a verb button (never "OK"), and focuses Cancel first. */
function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, cancelLabel = 'Cancel', destructive, loading, error, onConfirm }: Readonly<ConfirmDialogProps>) {
  // These dialogs are opened from state, not from a DialogTrigger, so Radix has no trigger to give focus back to.
  // Remember the element that had focus before the dialog took it, and return focus there on close.
  const openerRef = React.useRef<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    if (open && !openerRef.current && document.activeElement instanceof HTMLElement) openerRef.current = document.activeElement;
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description} size="sm" onOpenAutoFocus={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-autofocus]')?.focus();
      }} onCloseAutoFocus={(e) => {
        e.preventDefault();
        const opener = openerRef.current;
        openerRef.current = null;
        if (opener?.isConnected) opener.focus();
      }}>
        {error ? <p role="alert" className="mb-3 text-sm text-danger-text">{error}</p> : null}
        <DialogFooter className="mt-0">
          <Button variant="outline" data-autofocus onClick={() => onOpenChange(false)} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={destructive ? 'destructive' : 'primary'} loading={loading} onClick={() => void onConfirm()}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { Dialog, DialogTrigger, DialogClose, DialogContent, DialogFooter, ConfirmDialog };
