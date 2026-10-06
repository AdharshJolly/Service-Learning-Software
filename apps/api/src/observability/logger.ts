/**
 * Structured JSON logger (one line per event on stdout/stderr). Local-only: no network sink.
 * Sensitive values are redacted by key name before serialisation, so a careless call site cannot leak
 * passwords, session/CSRF tokens, cookies, authorization headers, file contents, report snapshots or secrets.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<LogLevel | 'silent', number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

const SENSITIVE_KEY = /pass(word|wd)?|secret|token|cookie|authorization|csrf|session(id)?$|api[-_]?key|credential|snapshot|^(content|contents|body|rawbody|filecontent|filebytes|bytes|data|payload)$/i;
const MAX_DEPTH = 4;
const MAX_STRING = 500;

export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) return '[BINARY]';
  if (value instanceof Error) return { name: value.name, message: redact(value.message, depth + 1) };
  if (depth >= MAX_DEPTH) return '[TRUNCATED]';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export type LogWriter = (level: LogLevel, line: string) => void;
const defaultWriter: LogWriter = (level, line) => {
  (level === 'error' || level === 'warn' ? console.error : console.log)(line);
};

let writer: LogWriter = defaultWriter;
let minLevel: LogLevel | 'silent' | undefined;

function threshold(): number {
  if (minLevel) return ORDER[minLevel];
  const env = process.env.LOG_LEVEL as LogLevel | 'silent' | undefined;
  if (env && env in ORDER) return ORDER[env];
  return process.env.NODE_ENV === 'test' ? ORDER.silent : ORDER.info;
}

/** Test hooks. */
export function setLogWriter(w: LogWriter | undefined, level?: LogLevel | 'silent'): void {
  writer = w ?? defaultWriter;
  minLevel = w ? (level ?? 'debug') : undefined;
}

export function log(level: LogLevel, msg: string, fields: Record<string, unknown> = {}): void {
  if (ORDER[level] < threshold()) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...(redact(fields) as Record<string, unknown>) });
  writer(level, line);
}

export const logger = {
  debug: (msg: string, f?: Record<string, unknown>) => log('debug', msg, f),
  info: (msg: string, f?: Record<string, unknown>) => log('info', msg, f),
  warn: (msg: string, f?: Record<string, unknown>) => log('warn', msg, f),
  error: (msg: string, f?: Record<string, unknown>) => log('error', msg, f),
};
