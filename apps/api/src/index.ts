import { app } from './app';
import { getConfig } from './config';
import { checkReadiness } from './health';
import { logger } from './observability/logger';
import { startReportWorker } from './reporting/jobs';
import { startAuthRetention } from './maintenance/purge-auth';
import { handleStreamRequest, websocketHandler, type SocketData } from './notifications/ws';

// Importing ./app validates configuration (fail-fast) before the server starts listening.
const config = getConfig();

/** Dependencies can come up a moment after the API (compose, orchestrators): retry briefly, then refuse to start. */
async function verifyDependencies(attempts = 5, delayMs = 1000): Promise<void> {
  let failed: string[] = [];
  for (let i = 1; i <= attempts; i++) {
    const checks = await checkReadiness();
    failed = Object.entries(checks).filter(([, v]) => v !== 'ok').map(([k]) => k);
    if (failed.length === 0) return;
    if (i < attempts) await new Promise((r) => setTimeout(r, delayMs));
  }
  // checkReadiness already logged the per-dependency cause (never including connection strings or secrets).
  logger.error('startup_failed', { unavailable: failed });
  throw new Error(`Startup aborted: required dependencies unavailable: ${failed.join(', ')}. See the preceding readiness_check_failed log lines.`);
}

await verifyDependencies();
startReportWorker();
startAuthRetention();

export default {
  port: config.port,
  async fetch(req: Request, server: { upgrade(req: Request, opts: { data: SocketData }): boolean }) {
    // The notification stream is the only WebSocket endpoint; everything else is the ordinary Hono app.
    return (await handleStreamRequest(req, server)) ?? app.fetch(req, server);
  },
  websocket: websocketHandler,
};
