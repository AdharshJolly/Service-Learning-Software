"use client";

import { useState } from 'react';
import { InlineAlert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** Shows whether the email went out; when it did not, the admin gets the link to hand over. */
export function AccountLinkNotice({ who, emailSent, emailError, link }: Readonly<{ who: string; emailSent: boolean; emailError?: string; link: string }>) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); }
  };
  if (emailSent) return <InlineAlert tone="success">Email sent to {who}.</InlineAlert>;
  return (
    <InlineAlert tone="warning" title={`Email not sent to ${who}`}>
      <p>{emailError ?? 'No mail provider is configured.'} Share this link with them directly.</p>
      <div className="mt-2 flex gap-2">
        <Input readOnly value={link} aria-label="Account link" onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" variant="outline" size="sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
    </InlineAlert>
  );
}
