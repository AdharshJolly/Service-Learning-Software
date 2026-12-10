import { describe, it, expect } from 'vitest';
import { redact } from '../../src/observability/logger';

describe('redact: database errors', () => {
  it('logs only the Postgres cause of a wrapped drizzle error, never the bound params', () => {
    const cause = Object.assign(new Error('duplicate key value violates unique constraint "x"'), { code: '23505', constraint_name: 'x' });
    const wrapped = Object.assign(new Error('Failed query: insert into users (email) values ($1)\nparams: secret@example.com'), { name: 'DrizzleQueryError', cause });
    const out = redact(wrapped) as Record<string, unknown>;
    expect(out).toMatchObject({ name: 'DrizzleQueryError', code: '23505', constraint_name: 'x' });
    expect(JSON.stringify(out)).not.toContain('secret@example.com');
  });

  it('strips a params tail from an error message that has no Postgres cause', () => {
    const out = redact(new Error('Failed query: select 1\nparams: secret@example.com')) as { message: string };
    expect(out.message).not.toContain('secret@example.com');
    expect(out.message).toContain('[REDACTED]');
  });

  it('leaves ordinary errors unchanged', () => {
    expect(redact(new Error('boom'))).toEqual({ name: 'Error', message: 'boom' });
  });
});
