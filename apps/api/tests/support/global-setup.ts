import { prepareTestDatabase } from './test-db';
import { TEST_DATABASE_URL } from './test-url';

export default async function setup() {
  await prepareTestDatabase(TEST_DATABASE_URL);
}
