import type { SessionRow, UserRow } from '../sessions';

/** Hono context variables set by the session middleware; shared so feature modules never import app.ts for the type. */
export type Env = {
  Variables: {
    user: UserRow;
    session: SessionRow;
    sessionToken: string;
    requestId: string;
  };
};
