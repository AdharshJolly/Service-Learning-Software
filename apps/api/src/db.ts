import { createDb } from '@service-learning/db';
import { getConfig } from './config';

const { db: pool } = getConfig();

export const { db, close: closeDb } = createDb(getConfig().databaseUrl, {
  max: pool.poolMax,
  idleTimeoutSeconds: pool.idleTimeoutSeconds,
  connectTimeoutSeconds: pool.connectTimeoutSeconds,
  statementTimeoutMs: pool.statementTimeoutMs,
});
