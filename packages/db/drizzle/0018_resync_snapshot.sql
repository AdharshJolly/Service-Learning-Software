-- No-op: resyncs the drizzle-kit snapshot after the drizzle-kit 0.31 upgrade.
-- The partial indexes and CHECK constraints it would add already exist from earlier hand-written migrations.
SELECT 1;
