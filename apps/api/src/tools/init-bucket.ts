/** Local MinIO bootstrap: `bun run storage:init-bucket`. Creates the configured bucket if missing. Never run by the server. */
import { getConfig } from '../config';
import { S3Storage } from '../storage';

const { storage } = getConfig();
if (storage.provider !== 's3' || !storage.s3) {
  console.error('STORAGE_PROVIDER is not s3; nothing to initialise.');
  process.exit(2);
}
try {
  const result = await new S3Storage(storage.s3).ensureBucket();
  console.log(`Bucket "${storage.s3.bucket}" ${result === 'created' ? 'created' : 'already exists'}.`);
} catch (error) {
  console.error(`Could not initialise bucket: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exit(1);
}
