/**
 * Centralised, validated API configuration. Loaded once at startup; the process
 * refuses to start if anything is missing or invalid. There are deliberately no
 * silent localhost / default-secret / default-database fallbacks.
 */

const PLACEHOLDER_SECRET = /replace|change[-_ ]?me|example|placeholder|secret-here/i;
const NODE_ENVS = ['development', 'test', 'production'] as const;

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  databaseUrl: string;
  frontendUrl: string;
  /** Exact, normalised origins allowed for CORS and state-changing requests. */
  allowedOrigins: string[];
  sessionSecret: string;
  sessionTtlMs: number;
  /** Directory for the local-disk evidence storage adapter (docs/field-visits-evidence.md). */
  evidenceStorageDir: string;
  /** Directory for the local-disk adapter that holds generated report artifacts (docs/reporting.md). */
  reportStorageDir: string;
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/** Parse and validate a single origin: scheme + host (+port) only. Returns the normalised origin. */
export function parseOrigin(value: string, nodeEnv: string, label: string): string {
  const raw = value.trim();
  if (raw === '*' || raw.includes('*')) {
    throw new Error(`${label}: wildcard origins are not allowed ("${raw}")`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label}: "${raw}" is not a valid URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${label}: "${raw}" must use http(s)`);
  }
  if (url.origin !== raw.replace(/\/+$/, '')) {
    throw new Error(`${label}: "${raw}" must be an origin only (no path, query or credentials); expected "${url.origin}"`);
  }
  if (nodeEnv === 'production') {
    if (url.protocol !== 'https:') {
      throw new Error(`${label}: "${raw}" must use https in production`);
    }
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost')) {
      throw new Error(`${label}: "${raw}" must not point at localhost in production`);
    }
  }
  return url.origin;
}

function parsePositiveNumber(raw: string | undefined, fallback: number, label: string, problems: string[], opts: { int?: boolean; min?: number; max?: number } = {}): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || (opts.int && !Number.isInteger(n)) || n < (opts.min ?? 0) || n > (opts.max ?? Infinity)) {
    problems.push(`${label}: "${raw}" is not a valid value`);
    return fallback;
  }
  return n;
}

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const problems: string[] = [];

  const nodeEnvRaw = env.NODE_ENV?.trim() || 'development';
  if (!(NODE_ENVS as readonly string[]).includes(nodeEnvRaw)) {
    problems.push(`NODE_ENV: "${nodeEnvRaw}" must be one of ${NODE_ENVS.join(', ')}`);
  }
  const nodeEnv = nodeEnvRaw as AppConfig['nodeEnv'];
  const isProduction = nodeEnv === 'production';

  const port = parsePositiveNumber(env.PORT, 3001, 'PORT', problems, { int: true, min: 1, max: 65535 });
  const ttlHours = parsePositiveNumber(env.SESSION_TTL_HOURS, 12, 'SESSION_TTL_HOURS', problems, { min: 0.01, max: 24 * 30 });

  const databaseUrl = env.DATABASE_URL?.trim() ?? '';
  if (!databaseUrl) problems.push('DATABASE_URL is required');
  else if (!/^postgres(ql)?:\/\//.test(databaseUrl)) problems.push('DATABASE_URL must be a postgres:// URL');

  const sessionSecret = env.SESSION_SECRET ?? '';
  if (!sessionSecret) problems.push('SESSION_SECRET is required');
  else if (sessionSecret.length < 32) problems.push('SESSION_SECRET must be at least 32 characters');
  else if (isProduction && PLACEHOLDER_SECRET.test(sessionSecret)) {
    problems.push('SESSION_SECRET looks like a placeholder; set a real random secret in production');
  }

  const frontendUrlRaw = env.FRONTEND_URL?.trim() ?? '';
  if (!frontendUrlRaw) problems.push('FRONTEND_URL is required');

  let frontendOrigin = '';
  if (frontendUrlRaw) {
    try {
      frontendOrigin = parseOrigin(frontendUrlRaw, nodeEnv, 'FRONTEND_URL');
    } catch (err) {
      problems.push((err as Error).message);
    }
  }

  const allowed = new Set<string>();
  if (frontendOrigin) allowed.add(frontendOrigin);
  for (const item of (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    try {
      allowed.add(parseOrigin(item, nodeEnv, 'CORS_ORIGINS'));
    } catch (err) {
      problems.push((err as Error).message);
    }
  }

  const evidenceStorageDirRaw = env.EVIDENCE_STORAGE_DIR?.trim() ?? '';
  if (isProduction && !evidenceStorageDirRaw) problems.push('EVIDENCE_STORAGE_DIR is required in production (the local-disk evidence adapter needs an explicit, persistent location)');

  const reportStorageDirRaw = env.REPORT_STORAGE_DIR?.trim() ?? '';
  if (isProduction && !reportStorageDirRaw) problems.push('REPORT_STORAGE_DIR is required in production (the local-disk adapter needs an explicit, persistent location for generated reports)');

  if (problems.length > 0) throw new ConfigError(problems);

  return {
    nodeEnv,
    isProduction,
    port,
    databaseUrl,
    frontendUrl: frontendOrigin,
    allowedOrigins: [...allowed],
    sessionSecret,
    sessionTtlMs: ttlHours * 60 * 60 * 1000,
    evidenceStorageDir: evidenceStorageDirRaw || '.storage/evidence',
    reportStorageDir: reportStorageDirRaw || '.storage/reports',
  };
}

let cached: AppConfig | undefined;
/** Memoised config for the running process. Throws ConfigError on first use if invalid. */
export function getConfig(): AppConfig {
  if (!cached) cached = loadConfig(process.env);
  return cached;
}
