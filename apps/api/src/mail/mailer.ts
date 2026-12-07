import type { MailConfig } from '../config';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export type MailResult = { ok: true } | { ok: false; error: string };

/**
 * Outbound email port. `send` never throws: a delivery failure is reported as `{ ok: false }` so callers (account creation,
 * bulk setup) can carry on and surface a copyable link instead of failing the whole operation.
 */
export interface Mailer {
  readonly provider: MailConfig['provider'];
  send(message: MailMessage): Promise<MailResult>;
}

/**
 * Development default: prints the message (including the link) to the server log. Nothing leaves the process.
 * With `redact` (production) the body, which holds a live account token, is never logged and the send is reported as
 * not delivered, so the admin gets the copyable link instead of a false "email sent".
 */
export class LogMailer implements Mailer {
  readonly provider = 'log' as const;
  constructor(
    private readonly write: (line: string) => void = (l) => console.info(l),
    private readonly redact = false,
  ) {}
  send(message: MailMessage): Promise<MailResult> {
    if (this.redact) {
      this.write(`[mail:log] to=${message.to} subject="${message.subject}" not sent: no mail provider configured`);
      return Promise.resolve({ ok: false, error: 'No mail provider is configured (MAIL_PROVIDER=log)' });
    }
    this.write(`[mail:log] to=${message.to} subject="${message.subject}"\n${message.text}`);
    return Promise.resolve({ ok: true });
  }
}

/** Minimal slice of a nodemailer transport; lets us load nodemailer lazily and fake it in tests. */
export interface SmtpTransport {
  sendMail(m: { from: string; to: string; subject: string; text: string; html?: string }): Promise<unknown>;
}
export type SmtpTransportFactory = (cfg: NonNullable<MailConfig['smtp']>) => Promise<SmtpTransport>;

/** Loads nodemailer on first use, so deployments that never use SMTP do not need it resolved at startup. */
const defaultSmtpFactory: SmtpTransportFactory = async (cfg) => {
  const specifier = 'nodemailer';
  const mod = (await import(specifier)) as { createTransport: (o: unknown) => SmtpTransport; default?: { createTransport: (o: unknown) => SmtpTransport } };
  const create = mod.createTransport ?? mod.default?.createTransport;
  if (!create) throw new Error('nodemailer is installed but exposes no createTransport');
  return create({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    requireTLS: cfg.port !== 465, // STARTTLS is mandatory on 587 (OCI Email Delivery)
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
};

export class SmtpMailer implements Mailer {
  readonly provider = 'smtp' as const;
  private transport: Promise<SmtpTransport> | null = null;
  constructor(
    private readonly cfg: NonNullable<MailConfig['smtp']>,
    private readonly from: string,
    private readonly factory: SmtpTransportFactory = defaultSmtpFactory,
  ) {}
  async send(message: MailMessage): Promise<MailResult> {
    try {
      this.transport ??= this.factory(this.cfg);
      const t = await this.transport;
      await t.sendMail({ from: this.from, ...message });
      return { ok: true };
    } catch (err) {
      this.transport = null; // allow a clean retry (e.g. package installed later, transient connect error)
      return { ok: false, error: errorText(err) };
    }
  }
}

/** Posts JSON to a Google Apps Script web app that calls MailApp.sendEmail (script in docs/operations.md). */
export class WebhookMailer implements Mailer {
  readonly provider = 'webhook' as const;
  constructor(
    private readonly cfg: NonNullable<MailConfig['webhook']>,
    private readonly from: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}
  async send(message: MailMessage): Promise<MailResult> {
    try {
      const res = await this.fetchFn(this.cfg.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secret: this.cfg.secret, from: this.from, ...message }),
        redirect: 'follow', // Apps Script answers through a redirect
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { ok: false, error: `webhook responded ${res.status}` };
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (body?.ok === false) return { ok: false, error: body.error ?? 'webhook reported failure' };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: errorText(err) };
    }
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createMailer(cfg: MailConfig, isProduction = false): Mailer {
  if (cfg.provider === 'smtp' && cfg.smtp) return new SmtpMailer(cfg.smtp, cfg.from);
  if (cfg.provider === 'webhook' && cfg.webhook) return new WebhookMailer(cfg.webhook, cfg.from);
  return new LogMailer(undefined, isProduction);
}
