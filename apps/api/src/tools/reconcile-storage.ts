/**
 * Storage audit and cleanup: `bun run storage:reconcile [--verify] [--delete-orphans [--min-age-hours=24]] [--dry-run]`.
 * Compares evidence and report rows with the blobs in the configured storage provider.
 * Without --delete-orphans it is report-only. With it, it deletes blobs the database no longer needs: unreferenced blobs
 * older than the grace period (default 24 h, so an in-flight upload is never removed) and blobs of soft-deleted evidence.
 * Deleting is refused when NODE_ENV=production until the withdrawal and retention checks of pilot plan section 7.1 pass.
 * It never deletes a blob a live row references. Exit code 0 = consistent, 1 = findings, 2 = could not run.
 */
import { schema } from '@service-learning/db';
import { getConfig } from '../config';
import { closeDb, db } from '../db';
import { getEvidenceStorage, getReportStorage, type ManagedArtifactStorage } from '../storage';
import { reconcileNamespace, sweepNamespace, type KnownBlob } from '../storage/reconcile';

const verify = process.argv.includes('--verify');
const deleteOrphans = process.argv.includes('--delete-orphans');
const dryRun = process.argv.includes('--dry-run');
const ageArg = process.argv.find((a) => a.startsWith('--min-age-hours='));
const minAgeHours = ageArg ? Number(ageArg.split('=')[1]) : 24;
if (!Number.isFinite(minAgeHours) || minAgeHours < 1) {
  console.error('--min-age-hours must be a number >= 1');
  process.exit(2);
}

// Retained work must survive until evidence is withdrawn instead of erased (pilot plan section 7.1).
if (deleteOrphans && !dryRun && getConfig().isProduction) {
  console.error('Deleting is blocked in this environment. Run with --dry-run to see what would be removed.');
  process.exit(2);
}

type Target = [string, ManagedArtifactStorage, KnownBlob[]];

async function loadTargets(): Promise<Target[]> {
  const evidenceRows = await db
    .select({ key: schema.evidence.storageKey, size: schema.evidence.sizeBytes, sha: schema.evidence.contentSha256, deletedAt: schema.evidence.deletedAt })
    .from(schema.evidence);
  const reportRows = await db
    .select({ key: schema.reportArtifacts.storageKey, size: schema.reportArtifacts.sizeBytes, sha: schema.reportArtifacts.contentSha256 })
    .from(schema.reportArtifacts);
  return [
    ['evidence', getEvidenceStorage(), evidenceRows.map((r) => ({ key: r.key, sizeBytes: r.size, contentSha256: r.sha, deleted: r.deletedAt !== null }))],
    ['reports', getReportStorage(), reportRows.map((r) => ({ key: r.key, sizeBytes: r.size, contentSha256: r.sha }))],
  ];
}

async function sweepAndReport([name, storage, known]: Target): Promise<void> {
  const swept = await sweepNamespace(storage, known, { minAgeMs: minAgeHours * 3_600_000, dryRun });
  console.log(`${name} (${storage.provider}): ${dryRun ? 'would delete' : 'deleted'} ${swept.deleted.length}, spared ${swept.spared.length} younger than ${minAgeHours} h`);
  for (const key of swept.deleted) console.log(`  DELETE ${key}`);
}

/** Reconciles one namespace and prints its findings; returns how many are left for a human. */
async function reconcileAndReport([name, storage, known]: Target): Promise<number> {
  const { findings } = await reconcileNamespace(storage, known, { verify });
  // After a real sweep, what it removed no longer shows up; whatever is left needs a human.
  console.log(`${name} (${storage.provider}): ${known.length} rows, ${findings.length} finding(s)${deleteOrphans && !dryRun ? ' remaining' : ''}`);
  for (const f of findings) console.log(`  ${f.kind} ${f.key}`);
  return findings.length;
}

async function main(): Promise<number> {
  const targets = await loadTargets();
  const remaining = await targets.reduce<Promise<number>>(async (prev, target) => {
    const acc = await prev;
    if (deleteOrphans) await sweepAndReport(target);
    return acc + (await reconcileAndReport(target));
  }, Promise.resolve(0));
  if (!deleteOrphans && remaining > 0) console.log('\nNothing was changed. Re-run with --delete-orphans to remove old unreferenced blobs (younger ones are always spared).');
  return remaining > 0 ? 1 : 0;
}
main()
  .then(async (code) => {
    await closeDb();
    process.exit(code);
  })
  .catch(async (error: unknown) => {
    console.error(`Reconcile could not run: ${error instanceof Error ? error.message : 'unknown error'}`);
    await closeDb().catch(() => {});
    process.exit(2);
  });
