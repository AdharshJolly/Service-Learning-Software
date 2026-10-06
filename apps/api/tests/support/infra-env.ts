import type { S3Config } from '../../src/config';

/** Local Docker services used by the infra test project (docker compose up -d redis && docker compose --profile s3 up -d minio). */
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';

export const TEST_S3: S3Config = {
  endpoint: process.env.TEST_S3_ENDPOINT ?? 'http://localhost:9000',
  region: 'us-east-1',
  bucket: process.env.TEST_S3_BUCKET ?? 'service-learning-test',
  accessKey: process.env.TEST_S3_ACCESS_KEY ?? 'minioadmin',
  secretKey: process.env.TEST_S3_SECRET_KEY ?? 'minioadmin-local-only',
  forcePathStyle: true,
};
