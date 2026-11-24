import { describe, it, expect, vi } from 'vitest';
import { LogMailer, SmtpMailer, WebhookMailer, createMailer, type SmtpTransport } from '../../src/mail/mailer';
import { inviteMessage } from '../../src/mail/templates';
import { loadConfig } from '../../src/config';

const msg = { to: 'a@example.test', subject: 's', text: 't' };
const smtpCfg = { host: 'smtp.example.test', port: 587, user: 'u', pass: 'p' };

describe('mailers', () => {
  it('log mailer writes the message and succeeds', async () => {
    const lines: string[] = [];
    expect(await new LogMailer((l) => lines.push(l)).send(msg)).toEqual({ ok: true });
    expect(lines[0]).toContain('a@example.test');
  });

  it('log mailer in production never logs the body and reports not sent', async () => {
    const lines: string[] = [];
    const secret = { ...msg, text: 'https://x.test/accept-invite?token=SECRET' };
    const res = await new LogMailer((l) => lines.push(l), true).send(secret);
    expect(res.ok).toBe(false);
    expect(lines.join('\n')).not.toContain('SECRET');
    expect(lines[0]).toContain('a@example.test');
  });

  it('smtp mailer sends through the transport and reports failures without throwing', async () => {
    const sendMail = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('quota'));
    const transport: SmtpTransport = { sendMail };
    const m = new SmtpMailer(smtpCfg, 'from@example.test', async () => transport);
    expect(await m.send(msg)).toEqual({ ok: true });
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ from: 'from@example.test', to: 'a@example.test' }));
    expect(await m.send(msg)).toEqual({ ok: false, error: 'quota' });
  });

  it('smtp mailer reports a factory failure as a send failure', async () => {
    const m = new SmtpMailer(smtpCfg, 'f@example.test', async () => {
      throw new Error('no nodemailer');
    });
    expect(await m.send(msg)).toEqual({ ok: false, error: 'no nodemailer' });
  });

  it('webhook mailer posts the secret and maps failures', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response('nope', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: 'Service invoked too many times' }), { status: 200 }))
      .mockRejectedValueOnce(new Error('network'));
    const m = new WebhookMailer({ url: 'https://script.example.test/exec', secret: 's3' }, 'f@example.test', fetchFn as unknown as typeof fetch);
    expect(await m.send(msg)).toEqual({ ok: true });
    expect(JSON.parse(fetchFn.mock.calls[0]![1].body)).toMatchObject({ secret: 's3', to: 'a@example.test' });
    expect(await m.send(msg)).toEqual({ ok: false, error: 'webhook responded 500' });
    expect(await m.send(msg)).toEqual({ ok: false, error: 'Service invoked too many times' });
    expect(await m.send(msg)).toEqual({ ok: false, error: 'network' });
  });

  it('invite template escapes the name in html and keeps the link', () => {
    const m = inviteMessage('a@example.test', '<b>x</b>', 'https://app.example.test/accept-invite?token=t', 48);
    expect(m.html).not.toContain('<b>x</b>');
    expect(m.text).toContain('https://app.example.test/accept-invite?token=t');
  });
});

describe('mail config', () => {
  const base = { DATABASE_URL: 'postgresql://u:p@db:5432/a', FRONTEND_URL: 'https://app.example.com', SESSION_SECRET: 'x'.repeat(48) };

  it('defaults to the log provider with a 48h token lifetime', () => {
    const c = loadConfig(base);
    expect(c.mail.provider).toBe('log');
    expect(c.mail.tokenTtlMs).toBe(48 * 3600 * 1000);
    expect(createMailer(c.mail).provider).toBe('log');
  });

  it('requires provider-specific settings', () => {
    expect(() => loadConfig({ ...base, MAIL_PROVIDER: 'smtp' })).toThrow(/SMTP_HOST/);
    expect(() => loadConfig({ ...base, MAIL_PROVIDER: 'webhook' })).toThrow(/MAIL_WEBHOOK_URL/);
    expect(() => loadConfig({ ...base, MAIL_PROVIDER: 'pigeon' })).toThrow(/MAIL_PROVIDER/);
  });

  it('accepts a complete smtp configuration', () => {
    const c = loadConfig({ ...base, MAIL_PROVIDER: 'smtp', SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p', MAIL_FROM: 'a@b.test' });
    expect(c.mail.smtp?.port).toBe(587);
    expect(createMailer(c.mail).provider).toBe('smtp');
  });
});
