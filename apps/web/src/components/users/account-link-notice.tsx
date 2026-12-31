"use client";

import { InlineAlert } from '@/components/ui/alert';
import { CopyLinkButton } from './copy-link-button';

function withoutTrailingStops(text: string): string {
  let end = text.length;
  while (end > 0 && /[.\s]/.test(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

/** Shows whether the email went out; when it did not, the admin gets a button that copies the link to hand over. */
export function AccountLinkNotice({ who, emailSent, emailError, link, kind = 'invite' }: Readonly<{ who: string; emailSent: boolean; emailError?: string; link: string; kind?: 'invite' | 'reset' }>) {
  if (emailSent) return <InlineAlert tone="success">Email sent to {who}.</InlineAlert>;
  return (
    <InlineAlert tone="warning" title={`Email not sent to ${who}`}>
      <p>
        {withoutTrailingStops(emailError ?? 'No mail provider is configured')}. Copy the link and share it with them
        directly.
      </p>
      <div className="mt-2">
        <CopyLinkButton link={link} label={kind === 'reset' ? 'Copy reset link' : 'Copy invite link'} />
      </div>
    </InlineAlert>
  );
}
