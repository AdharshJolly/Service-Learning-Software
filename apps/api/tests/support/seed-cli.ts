/**
 * Prepares the isolated test database (create, migrate, load deterministic fixtures).
 * Used by `bun run test:db:prepare` and by the Playwright global setup.
 *   TEST_DATABASE_URL must point at a database whose name ends in "_test".
 */
import { prepareTestDatabase } from './test-db';
import { TEST_DATABASE_URL } from './test-url';

const url = TEST_DATABASE_URL;
prepareTestDatabase(url)
  .then(() => {
    console.log('Test database ready.');
    process.exit(0);
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
