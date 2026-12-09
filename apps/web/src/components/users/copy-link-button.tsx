"use client";

import { useState } from 'react';
import { Button } from '@/components/ui/button';

/** Copies an account link without ever showing it on screen. */
export function CopyLinkButton({ link, label = 'Copy invite link', variant = 'outline' }: Readonly<{ link: string; label?: string; variant?: 'outline' | 'ghost' }>) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Button type="button" variant={variant} size="sm" onClick={copy} aria-live="polite">
      {copied ? 'Copied' : label}
    </Button>
  );
}
