/**
 * Retention for asynchronous report jobs: `bun run jobs:purge [--days=30]`. Deletes SUCCEEDED/FAILED jobs finished more
 * than N days ago. Reports and their artifacts are immutable by design and are never touched.
 */
import { closeDb } from '../db';
import { purgeFinishedJobs } from '../reporting/jobs';

const daysArg = process.argv.find((a) => a.startsWith('--days='));
const days = daysArg ? Number(daysArg.split('=')[1]) : 30;
if (!Number.isFinite(days) || days < 1) {
  console.error('--days must be a number >= 1');
  process.exit(2);
}

purgeFinishedJobs(days)
  .then(async (n) => {
    console.log(`Purged ${n} finished report job(s) older than ${days} day(s).`);
    await closeDb();
    process.exit(0);
  })
  .catch(async (error: unknown) => {
    console.error(`Purge could not run: ${error instanceof Error ? error.message : 'unknown error'}`);
    await closeDb().catch(() => {});
    process.exit(2);
  });
