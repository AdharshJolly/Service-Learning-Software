"use client";

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Copies an account link without showing it on screen.
 * Only if the browser refuses the clipboard does it reveal the link, read-only and pre-selected, so the admin can still hand it over.
 */
export function CopyLinkButton({ link, label = 'Copy invite link', variant = 'outline' }: Readonly<{ link: string; label?: string; variant?: 'outline' | 'ghost' }>) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const fallback = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (failed) fallback.current?.select();
  }, [failed]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setFailed(true);
    }
  };
  return (
    <span className="inline-flex flex-col items-start gap-2">
      <Button type="button" variant={variant} size="sm" onClick={copy} aria-live="polite">
        {copied ? 'Copied' : label}
      </Button>
      {failed && (
        <span role="alert" className="flex flex-col gap-1 text-caption">
          <span>Could not copy automatically. Select the link below and copy it.</span>
          <input
            readOnly
            value={link}
            aria-label="Link to copy"
            ref={fallback}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full min-w-64 rounded-md border border-border bg-background px-2 py-1 text-sm"
          />
        </span>
      )}
    </span>
  );
}
