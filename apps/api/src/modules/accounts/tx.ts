import type { db } from '../../db';

/** A drizzle transaction handle (the callback argument of `db.transaction`). */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
