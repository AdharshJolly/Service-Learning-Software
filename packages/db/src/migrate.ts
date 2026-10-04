import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { fileURLToPath } from 'node:url';
import * as schema from './schema';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is required to run migrations.');
  process.exit(1);
}
const url: string = connectionString;
const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

async function main() {
  console.log('Running migrations...');
  const migrationClient = postgres(url, { max: 1 });
  const db = drizzle(migrationClient, { schema });
  
  await migrate(db, { migrationsFolder });
  
  console.log('Migrations complete.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
