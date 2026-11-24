import type { AppConfig } from '../config';
import type { Mailer } from '../mail/mailer';
import type { SessionEvents } from './session-events';

/**
 * Application-level dependencies, chosen once at the composition root (app.ts) and handed to the modules that need them
 * (Milestone L7). Deliberately small: configuration and the session-event port. It carries no request data, no Hono
 * context and no database handle; query modules and the shared pool stay behind their own boundaries.
 */
export interface AppContext {
  config: AppConfig;
  sessionEvents: SessionEvents;
  mailer: Mailer;
}
