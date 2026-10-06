import { sql } from '@service-learning/db';
import { getConfig } from './config';
import { db } from './db';
import { logger } from './observability/logger';
import { getEvidenceStorage, getReportStorage } from './storage';
import { getScanner } from './malware';
import { getRateLimiter } from './rate-limit';

export type CheckName = 'database' | 'rateLimiter' | 'evidenceStorage' | 'reportStorage' | 'malwareScanner';
export type CheckResult = 'ok' | 'failed';

const CHECK_TIMEOUT_MS = 2000;

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('check timed out')), CHECK_TIMEOUT_MS);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Only dependencies required by the selected config are probed: the rate limiter is pinged
 * only for provider=redis, the scanner only when scanning is mandatory (or clamav is selected),
 * storage is the selected provider. Failure detail is logged, never returned.
 */
export async function checkReadiness(): Promise<Record<string, CheckResult>> {
  const config = getConfig();
  const probes: [CheckName, () => Promise<unknown>][] = [
    ['database', async () => db.execute(sql`select 1`)],
    ['evidenceStorage', () => getEvidenceStorage().ping()],
    ['reportStorage', () => getReportStorage().ping()],
  ];
  if (config.rateLimit.provider === 'redis') probes.push(['rateLimiter', () => getRateLimiter().ping()]);
  if (config.malware.scanner !== 'none' || config.malware.required) probes.push(['malwareScanner', () => getScanner().ping()]);

  const entries = await Promise.all(
    probes.map(async ([name, probe]): Promise<[string, CheckResult]> => {
      try {
        await withTimeout(probe());
        return [name, 'ok'];
      } catch (error) {
        logger.error('readiness_check_failed', { check: name, error });
        return [name, 'failed'];
      }
    }),
  );
  return Object.fromEntries(entries);
}
