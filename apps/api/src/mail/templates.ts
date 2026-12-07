import type { MailMessage } from './mailer';

function escapeHtml(s: string): string {
  return s.replaceAll(/&/g, '&amp;').replaceAll(/</g, '&lt;').replaceAll(/>/g, '&gt;').replaceAll(/"/g, '&quot;');
}

function build(to: string, subject: string, name: string, intro: string, link: string, ttlHours: number): MailMessage {
  const text = `Hello ${name},\n\n${intro}\n\n${link}\n\nThis link works once and expires in ${ttlHours} hours. If you did not expect this email, ignore it.`;
  const html = `<p>Hello ${escapeHtml(name)},</p><p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p><p>This link works once and expires in ${ttlHours} hours. If you did not expect this email, ignore it.</p>`;
  return { to, subject, text, html };
}

export function inviteMessage(to: string, name: string, link: string, ttlHours: number): MailMessage {
  return build(to, 'Set up your Service Learning account', name, 'An account was created for you. Use the link below to choose your password.', link, ttlHours);
}

export function resetMessage(to: string, name: string, link: string, ttlHours: number): MailMessage {
  return build(to, 'Reset your Service Learning password', name, 'An administrator issued a password reset for your account. Use the link below to choose a new password.', link, ttlHours);
}
