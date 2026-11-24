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
  storage: StorageConfig;
  redis: { url: string | null };
  malware: MalwareConfig;
  rateLimit: RateLimitConfig;
  limits: { maxJsonBodyBytes: number };
  db: { poolMax: number; idleTimeoutSeconds: number; connectTimeoutSeconds: number; statementTimeoutMs: number };
  proxy: { trustProxy: boolean };
  mail: MailConfig;
}

export type MailProviderName = 'log' | 'smtp' | 'webhook';
export interface MailConfig {
  provider: MailProviderName;
  from: string;
  /** Present exactly when provider === 'smtp'. */
  smtp: { host: string; port: number; user: string; pass: string } | null;
  /** Present exactly when provider === 'webhook'. */
  webhook: { url: string; secret: string } | null;
  /** Lifetime of invite and password-reset links. */
  tokenTtlMs: number;
}

export type StorageProviderName = 'local' | 's3';
export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  forcePathStyle: boolean;
}
export interface StorageConfig {
  provider: StorageProviderName;
  /** Present exactly when provider === 's3'. */
  s3: S3Config | null;
}

export type MalwareScannerName = 'none' | 'clamav';
export interface MalwareConfig {
  scanner: MalwareScannerName;
  /** When true, a scanner that is unreachable or errors rejects the upload (never treated as clean). */
  required: boolean;
  clamav: { host: string; port: number; timeoutMs: number };
}

export type RateLimitProviderName = 'redis' | 'memory';
/** Token bucket: `capacity` tokens, refilled at capacity/windowSeconds tokens per second. */
export interface RateLimitPolicyConfig { capacity: number; windowSeconds: number }
export const RATE_LIMIT_POLICY_NAMES = ['loginIp', 'loginAccount', 'mutation', 'upload', 'report', 'expensiveRead'] as const;
export type RateLimitPolicyName = (typeof RATE_LIMIT_POLICY_NAMES)[number];
export interface RateLimitConfig {
  provider: RateLimitProviderName;
  policies: Record<RateLimitPolicyName, RateLimitPolicyConfig>;
}

const RATE_LIMIT_DEFAULTS: Record<RateLimitPolicyName, [string, string]> = {
  loginIp: ['RATE_LIMIT_LOGIN_IP', '20/300'],
  loginAccount: ['RATE_LIMIT_LOGIN_ACCOUNT', '8/300'],
  mutation: ['RATE_LIMIT_MUTATION', '120/60'],
  upload: ['RATE_LIMIT_UPLOAD', '20/300'],
  report: ['RATE_LIMIT_REPORT', '10/300'],
  expensiveRead: ['RATE_LIMIT_EXPENSIVE_READ', '60/60'],
};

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

/** `capacity/windowSeconds`, e.g. "20/300" = a burst of 20, refilled evenly over 5 minutes. */
function parseRateLimitPolicy(raw: string, label: string, problems: string[]): RateLimitPolicyConfig {
  const m = /^(\d{1,6})\/(\d{1,6})$/.exec(raw.trim());
  if (!m || Number(m[1]) < 1 || Number(m[2]) < 1) {
    problems.push(`${label}: "${raw}" must look like <capacity>/<windowSeconds>, e.g. 20/300`);
    return { capacity: 1, windowSeconds: 1 };
  }
  return { capacity: Number(m[1]), windowSeconds: Number(m[2]) };
}

function parseBool(raw: string | undefined, fallback: boolean, label: string, problems: string[]): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = raw.trim().toLowerCase();
  if (['true', '1', 'yes'].includes(v)) return true;
  if (['false', '0', 'no'].includes(v)) return false;
  problems.push(`${label}: "${raw}" must be true or false`);
  return fallback;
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

  // The local-disk directories are only mandatory when artifacts are stored on local disk.
  const usesS3Storage = env.STORAGE_PROVIDER?.trim() === 's3';
  const evidenceStorageDirRaw = env.EVIDENCE_STORAGE_DIR?.trim() ?? '';
  if (isProduction && !usesS3Storage && !evidenceStorageDirRaw) problems.push('EVIDENCE_STORAGE_DIR is required in production (the local-disk evidence adapter needs an explicit, persistent location)');

  const reportStorageDirRaw = env.REPORT_STORAGE_DIR?.trim() ?? '';
  if (isProduction && !usesS3Storage && !reportStorageDirRaw) problems.push('REPORT_STORAGE_DIR is required in production (the local-disk adapter needs an explicit, persistent location for generated reports)');

  // ---- Redis ----
  const redisUrl = env.REDIS_URL?.trim() || null;
  if (redisUrl) {
    try {
      const u = new URL(redisUrl);
      if (u.protocol !== 'redis:' && u.protocol !== 'rediss:') problems.push('REDIS_URL must be a redis:// or rediss:// URL');
    } catch {
      problems.push('REDIS_URL is not a valid URL');
    }
  }

  // ---- Storage provider: explicit, never a silent fallback ----
  const providerRaw = env.STORAGE_PROVIDER?.trim() ?? '';
  if (isProduction && !providerRaw) problems.push('STORAGE_PROVIDER is required in production (local or s3)');
  const providerName = providerRaw || 'local';
  let provider: StorageProviderName = 'local';
  if (providerName === 'local' || providerName === 's3') provider = providerName;
  else problems.push(`STORAGE_PROVIDER: "${providerName}" must be one of local, s3`);

  let s3: S3Config | null = null;
  if (provider === 's3') {
    const need = (name: string) => {
      const v = env[name]?.trim() ?? '';
      if (!v) problems.push(`${name} is required when STORAGE_PROVIDER=s3`);
      return v;
    };
    const endpoint = need('S3_ENDPOINT');
    const bucket = need('S3_BUCKET');
    const accessKey = need('S3_ACCESS_KEY');
    const secretKey = need('S3_SECRET_KEY');
    const region = env.S3_REGION?.trim() || 'us-east-1';
    const forcePathStyle = parseBool(env.S3_FORCE_PATH_STYLE, true, 'S3_FORCE_PATH_STYLE', problems);
    let endpointOrigin = endpoint;
    if (endpoint) {
      try {
        const u = new URL(endpoint);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') problems.push('S3_ENDPOINT must be an http(s) URL');
        else if (isProduction && u.protocol !== 'https:' && !parseBool(env.S3_ALLOW_INSECURE_ENDPOINT, false, 'S3_ALLOW_INSECURE_ENDPOINT', problems)) {
          problems.push('S3_ENDPOINT must use https in production (set S3_ALLOW_INSECURE_ENDPOINT=true only for a private, trusted network)');
        }
        endpointOrigin = u.origin;
      } catch {
        problems.push('S3_ENDPOINT is not a valid URL');
      }
    }
    if (bucket && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) problems.push('S3_BUCKET is not a valid bucket name (3-63 chars: lowercase letters, digits, dots, hyphens)');
    s3 = { endpoint: endpointOrigin, region, bucket, accessKey, secretKey, forcePathStyle };
  }

  // ---- Malware scanning ----
  const scannerRaw = env.MALWARE_SCANNER?.trim() || 'none';
  let scanner: MalwareScannerName = 'none';
  if (scannerRaw === 'none' || scannerRaw === 'clamav') scanner = scannerRaw;
  else problems.push(`MALWARE_SCANNER: "${scannerRaw}" must be one of none, clamav`);
  const scanRequired = parseBool(env.MALWARE_SCAN_REQUIRED, isProduction, 'MALWARE_SCAN_REQUIRED', problems);
  if (scanRequired && scanner === 'none') {
    problems.push('MALWARE_SCAN_REQUIRED is true but MALWARE_SCANNER=none; set MALWARE_SCANNER=clamav' + (isProduction ? ' (or set MALWARE_SCAN_REQUIRED=false to knowingly accept unscanned uploads)' : ''));
  }
  const clamav = {
    host: env.CLAMAV_HOST?.trim() || 'localhost',
    port: parsePositiveNumber(env.CLAMAV_PORT, 3310, 'CLAMAV_PORT', problems, { int: true, min: 1, max: 65535 }),
    timeoutMs: parsePositiveNumber(env.CLAMAV_TIMEOUT_MS, 15000, 'CLAMAV_TIMEOUT_MS', problems, { int: true, min: 100, max: 300000 }),
  };

  // ---- Rate limiting ----
  const rlProviderRaw = env.RATE_LIMIT_PROVIDER?.trim() || (isProduction ? '' : 'memory');
  let rlProvider: RateLimitProviderName = 'memory';
  if (!rlProviderRaw) problems.push('RATE_LIMIT_PROVIDER is required in production (must be redis: a per-process limiter does not work across instances)');
  else if (rlProviderRaw === 'redis' || rlProviderRaw === 'memory') {
    rlProvider = rlProviderRaw;
    if (isProduction && rlProvider === 'memory') problems.push('RATE_LIMIT_PROVIDER=memory is not allowed in production; use redis');
  } else problems.push(`RATE_LIMIT_PROVIDER: "${rlProviderRaw}" must be one of redis, memory`);
  if (rlProvider === 'redis' && !redisUrl) problems.push('REDIS_URL is required when RATE_LIMIT_PROVIDER=redis');
  const policies = {} as Record<RateLimitPolicyName, RateLimitPolicyConfig>;
  for (const name of RATE_LIMIT_POLICY_NAMES) {
    const [envName, dflt] = RATE_LIMIT_DEFAULTS[name];
    policies[name] = parseRateLimitPolicy(env[envName]?.trim() || dflt, envName, problems);
  }

  // ---- Limits, database pool, proxy ----
  const maxJsonBodyBytes = parsePositiveNumber(env.MAX_JSON_BODY_BYTES, 1024 * 1024, 'MAX_JSON_BODY_BYTES', problems, { int: true, min: 1024, max: 64 * 1024 * 1024 });
  const db = {
    poolMax: parsePositiveNumber(env.DB_POOL_MAX, 10, 'DB_POOL_MAX', problems, { int: true, min: 1, max: 200 }),
    idleTimeoutSeconds: parsePositiveNumber(env.DB_IDLE_TIMEOUT_SECONDS, 30, 'DB_IDLE_TIMEOUT_SECONDS', problems, { int: true, min: 1, max: 3600 }),
    connectTimeoutSeconds: parsePositiveNumber(env.DB_CONNECT_TIMEOUT_SECONDS, 10, 'DB_CONNECT_TIMEOUT_SECONDS', problems, { int: true, min: 1, max: 120 }),
    statementTimeoutMs: parsePositiveNumber(env.DB_STATEMENT_TIMEOUT_MS, 30000, 'DB_STATEMENT_TIMEOUT_MS', problems, { int: true, min: 100, max: 600000 }),
  };
  const trustProxy = parseBool(env.TRUST_PROXY, false, 'TRUST_PROXY', problems);

  // ---- Mail (invite / reset links) ----
  const mailProviderRaw = env.MAIL_PROVIDER?.trim() || 'log';
  let mailProvider: MailProviderName = 'log';
  if (mailProviderRaw === 'log' || mailProviderRaw === 'smtp' || mailProviderRaw === 'webhook') mailProvider = mailProviderRaw;
  else problems.push(`MAIL_PROVIDER: "${mailProviderRaw}" must be one of log, smtp, webhook`);
  const mailFrom = env.MAIL_FROM?.trim() || 'Service Learning <no-reply@localhost>';
  let smtp: MailConfig['smtp'] = null;
  let webhook: MailConfig['webhook'] = null;
  if (mailProvider === 'smtp') {
    const host = env.SMTP_HOST?.trim() ?? '';
    const user = env.SMTP_USER?.trim() ?? '';
    const pass = env.SMTP_PASS ?? '';
    if (!host) problems.push('SMTP_HOST is required when MAIL_PROVIDER=smtp');
    if (!user) problems.push('SMTP_USER is required when MAIL_PROVIDER=smtp');
    if (!pass) problems.push('SMTP_PASS is required when MAIL_PROVIDER=smtp');
    if (!env.MAIL_FROM?.trim()) problems.push('MAIL_FROM is required when MAIL_PROVIDER=smtp (must be an approved sender)');
    smtp = { host, port: parsePositiveNumber(env.SMTP_PORT, 587, 'SMTP_PORT', problems, { int: true, min: 1, max: 65535 }), user, pass };
  } else if (mailProvider === 'webhook') {
    const url = env.MAIL_WEBHOOK_URL?.trim() ?? '';
    const secret = env.MAIL_WEBHOOK_SECRET ?? '';
    if (!url) problems.push('MAIL_WEBHOOK_URL is required when MAIL_PROVIDER=webhook');
    else {
      try {
        const u = new URL(url);
        if (u.protocol !== 'https:' && !(u.protocol === 'http:' && !isProduction)) problems.push('MAIL_WEBHOOK_URL must be an https URL');
      } catch {
        problems.push('MAIL_WEBHOOK_URL is not a valid URL');
      }
    }
    if (!secret) problems.push('MAIL_WEBHOOK_SECRET is required when MAIL_PROVIDER=webhook');
    webhook = { url, secret };
  }
  const mailTokenTtlHours = parsePositiveNumber(env.ACCOUNT_TOKEN_TTL_HOURS, 48, 'ACCOUNT_TOKEN_TTL_HOURS', problems, { min: 0.1, max: 24 * 14 });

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
    storage: { provider, s3 },
    redis: { url: redisUrl },
    malware: { scanner, required: scanRequired, clamav },
    rateLimit: { provider: rlProvider, policies },
    limits: { maxJsonBodyBytes },
    db,
    proxy: { trustProxy },
    mail: { provider: mailProvider, from: mailFrom, smtp, webhook, tokenTtlMs: mailTokenTtlHours * 60 * 60 * 1000 },
  };
}

let cached: AppConfig | undefined;
/** Memoised config for the running process. Throws ConfigError on first use if invalid. */
export function getConfig(): AppConfig {
  if (!cached) cached = loadConfig(process.env);
  return cached;
}
