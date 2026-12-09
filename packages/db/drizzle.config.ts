import { defineConfig } from 'drizzle-kit';

// `drizzle-kit generate` only needs the schema. DATABASE_URL is required for commands
// that connect (push/studio) and must be provided explicitly � there is no default.
export default defineConfig({
  schema: './src/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  ...(process.env.DATABASE_URL ? { dbCredentials: { connectionString: process.env.DATABASE_URL } } : {}),
});
