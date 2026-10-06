/**
 * Report-only storage audit: `bun run storage:reconcile [--verify]`.
 * Compares evidence and report rows with the blobs in the configured storage provider.
 * Exit code 0 = consistent, 1 = findings, 2 = could not run. Never deletes anything.
 */
import { schema } from '@service-learning/db';
import { closeDb, db } from '../db';
import { getEvidenceStorage, getReportStorage, type ManagedArtifactStorage } from '../storage';
import { reconcileNamespace, type KnownBlob } from '../storage/reconcile';

const verify = process.argv.includes('--verify');

async function main(): Promise<number> {
  const evidenceRows = await db
    .select({ key: schema.evidence.storageKey, size: schema.evidence.sizeBytes, sha: schema.evidence.contentSha256, deletedAt: schema.evidence.deletedAt })
    .from(schema.evidence);
  const reportRows = await db
    .select({ key: schema.reportArtifacts.storageKey, size: schema.reportArtifacts.sizeBytes, sha: schema.reportArtifacts.contentSha256 })
    .from(schema.reportArtifacts);

  const targets: [string, ManagedArtifactStorage, KnownBlob[]][] = [
    ['evidence', getEvidenceStorage(), evidenceRows.map((r) => ({ key: r.key, sizeBytes: r.size, contentSha256: r.sha, deleted: r.deletedAt !== null }))],
    ['reports', getReportStorage(), reportRows.map((r) => ({ key: r.key, sizeBytes: r.size, contentSha256: r.sha }))],
  ];

  let total = 0;
  for (const [name, storage, known] of targets) {
    const { findings } = await reconcileNamespace(storage, known, { verify });
    total += findings.length;
    console.log(`${name} (${storage.provider}): ${known.length} rows, ${findings.length} finding(s)`);
    for (const f of findings) console.log(`  ${f.kind} ${f.key}`);
  }
  if (total > 0) console.log('\nNothing was changed. ORPHAN_BLOB entries may be uploads still in flight; review before deleting.');
  return total > 0 ? 1 : 0;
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
