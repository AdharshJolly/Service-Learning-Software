import { createDb } from '@service-learning/db';
import { getConfig } from './config';

export const { db, close: closeDb } = createDb(getConfig().databaseUrl);
