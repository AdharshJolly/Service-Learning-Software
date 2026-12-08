// Test-only default (local docker-compose Postgres). assertTestDatabase() refuses any DB not named *_test.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/service_learning_test';

import { parseOrigin } from '../../src/config';

// Origins the tests act as. Requests go straight into the Hono app, so nothing listens on these; override if needed.
// Normalised with the API's own parser, so "http://localhost:3000/" compares equal to the configured origin.
const origin = (name: string, fallback: string) => parseOrigin(process.env[name] ?? fallback, 'test', name);
export const TEST_APP_ORIGIN = origin('TEST_APP_ORIGIN', 'http://localhost:3000');
export const TEST_API_ORIGIN = origin('TEST_API_ORIGIN', 'http://localhost:3001');
/** An origin that is never allowed, for cross-site checks. */
export const TEST_EVIL_ORIGIN = origin('TEST_EVIL_ORIGIN', 'http://evil.localhost:3000');
