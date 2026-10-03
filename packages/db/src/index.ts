import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

const connectionString = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/service_learning';

const client = postgres(connectionString);
export const db = drizzle(client, { schema });
export { schema };

// Re-export drizzle-orm helpers so all workspace consumers use the same module
export { eq, and, inArray, sql, ne } from 'drizzle-orm';
