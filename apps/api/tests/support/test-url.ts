// Test-only default (local docker-compose Postgres). assertTestDatabase() refuses any DB not named *_test.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/service_learning_test';
