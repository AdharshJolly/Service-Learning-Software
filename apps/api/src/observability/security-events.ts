import { logger } from './logger';

export const SECURITY_EVENT_TYPES = [
  'LOGIN_SUCCESS',
  'LOGIN_FAILURE',
  'LOGIN_RATE_LIMITED',
  'LOGOUT',
  'SESSION_REVOKED',
  'FORBIDDEN_ACCESS',
  'CSRF_FAILURE',
  'INVALID_ORIGIN',
  'MALWARE_DETECTED',
  'RATE_LIMITED',
] as const;
export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];

export interface SecurityEvent {
  type: SecurityEventType;
  requestId?: string;
  userId?: string;
  ip?: string;
  /** Small, non-sensitive context only (route category, policy name, signature). Redacted again by the logger. */
  detail?: Record<string, unknown>;
}

/** Future sinks (SIEM, DB log, alerting) implement this; today the only sink writes structured local logs. */
export interface SecurityEventSink {
  emit(event: SecurityEvent): void;
}

export class LogSecurityEventSink implements SecurityEventSink {
  emit(event: SecurityEvent): void {
    const level = event.type === 'LOGIN_SUCCESS' || event.type === 'LOGOUT' ? 'info' : 'warn';
    logger[level]('security_event', { event: event.type, requestId: event.requestId, userId: event.userId, ip: event.ip, ...event.detail });
  }
}

let sinks: SecurityEventSink[] = [new LogSecurityEventSink()];

export function setSecurityEventSinks(next: SecurityEventSink[] | undefined): void {
  sinks = next ?? [new LogSecurityEventSink()];
}

/** Never throws: a failing sink must not break the request that triggered the event. */
export function emitSecurityEvent(event: SecurityEvent): void {
  for (const sink of sinks) {
    try {
      sink.emit(event);
    } catch {
      /* swallowed on purpose */
    }
  }
}
