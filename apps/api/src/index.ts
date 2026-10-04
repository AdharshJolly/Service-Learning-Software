import { app } from './app';
import { getConfig } from './config';

// Importing ./app validates configuration (fail-fast) before the server starts listening.
export default {
  port: getConfig().port,
  fetch: app.fetch,
};
