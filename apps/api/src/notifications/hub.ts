/**
 * In-process fan-out of live notifications to connected sockets (Milestone K, ADR 25).
 *
 * Delivery is a courtesy on top of PostgreSQL: a message that is not delivered here (user offline, socket broken, another
 * process) is still in the database and is recovered by the client on reconnect. So nothing in this file can make a workflow
 * action fail, and nothing here is a source of truth.
 *
 * The hub knows only a minimal connection interface so it is testable without a server. State is per process: running more
 * than one API instance needs a cross-process fan-out (documented in docs/notifications.md); the recovery path keeps that
 * degraded mode correct (live delivery only reaches sockets on the same instance; the rest catch up on reconnect/refresh).
 */
export interface HubConnection {
  readonly userId: string;
  readonly sessionId: string;
  /** Session expiry; a connection past it is closed instead of being sent anything. */
  readonly sessionExpiresAt: Date;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export class NotificationHub {
  private readonly byUser = new Map<string, Set<HubConnection>>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  /** Register a connection; returns the function that removes it (idempotent). */
  subscribe(conn: HubConnection): () => void {
    let set = this.byUser.get(conn.userId);
    if (!set) this.byUser.set(conn.userId, (set = new Set()));
    set.add(conn);
    return () => this.remove(conn);
  }

  private remove(conn: HubConnection) {
    const set = this.byUser.get(conn.userId);
    if (!set) return;
    set.delete(conn);
    if (set.size === 0) this.byUser.delete(conn.userId);
  }

  connectionCount(userId?: string): number {
    if (userId !== undefined) return this.byUser.get(userId)?.size ?? 0;
    let n = 0;
    for (const s of this.byUser.values()) n += s.size;
    return n;
  }

  /** Send to every live connection of exactly one user. Returns how many connections accepted the message. */
  publish(userId: string, message: unknown): number {
    const set = this.byUser.get(userId);
    if (!set) return 0;
    const data = JSON.stringify(message);
    let delivered = 0;
    for (const conn of [...set]) {
      if (conn.sessionExpiresAt <= this.now()) {
        this.drop(conn, 4401, 'session expired');
        continue;
      }
      try {
        conn.send(data);
        delivered += 1;
      } catch {
        this.drop(conn, 1011, 'send failed'); // a broken socket must not affect the others or the caller
      }
    }
    return delivered;
  }

  private drop(conn: HubConnection, code: number, reason: string) {
    this.remove(conn);
    try {
      conn.close(code, reason);
    } catch {
      /* already gone */
    }
  }

  /** Logout / revoke: close the sockets of one session. */
  disconnectSession(sessionId: string, reason = 'session ended'): void {
    for (const set of this.byUser.values()) {
      for (const c of [...set]) if (c.sessionId === sessionId) this.drop(c, 4401, reason);
    }
  }

  /** Account deactivation: close every socket of the user. */
  disconnectUser(userId: string, reason = 'account disabled'): void {
    for (const c of [...(this.byUser.get(userId) ?? [])]) this.drop(c, 4403, reason);
  }
}

export const notificationHub = new NotificationHub();
