import { schema, eq, and } from '@service-learning/db';
import { db } from '../db';
import { logger } from '../observability/logger';
import { notificationHub } from './hub';
import {
  dedupeKeyFor, describeNotification, selectRecipients,
  type Candidate, type DomainEventInput, type RecipientRole,
} from './events';

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type NotificationRow = typeof schema.notifications.$inferSelect;

/** Public shape (what REST returns and WebSocket pushes). One object both ways so the client has one parser. */
export function toNotificationDto(n: NotificationRow) {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    actorUserId: n.actorUserId,
    actorDisplayName: n.actorDisplayName,
    entityType: n.entityType,
    entityId: n.entityId,
    metadata: n.metadata as Record<string, unknown>,
    createdAt: n.createdAt.toISOString(),
    readAt: n.readAt ? n.readAt.toISOString() : null,
  };
}
export type NotificationDto = ReturnType<typeof toNotificationDto>;

async function actorDisplayName(tx: Tx, userId: string): Promise<string> {
  const [s] = await tx.select({ name: schema.studentProfiles.name }).from(schema.studentProfiles).where(eq(schema.studentProfiles.userId, userId)).limit(1);
  if (s) return s.name;
  const [f] = await tx.select({ name: schema.facultyProfiles.name }).from(schema.facultyProfiles).where(eq(schema.facultyProfiles.userId, userId)).limit(1);
  if (f) return f.name;
  const [u] = await tx.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  return u?.email ?? 'Someone';
}

/** Team members and assigned faculty, ACTIVE accounts only, read inside the transaction so they are the relationships at commit. */
async function teamCandidates(tx: Tx, teamId: string): Promise<Candidate[]> {
  const students = await tx
    .select({ userId: schema.users.id, role: schema.users.role })
    .from(schema.teamMembers)
    .innerJoin(schema.studentProfiles, eq(schema.teamMembers.studentId, schema.studentProfiles.id))
    .innerJoin(schema.users, eq(schema.studentProfiles.userId, schema.users.id))
    .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.users.status, 'ACTIVE')));
  const faculty = await tx
    .select({ userId: schema.users.id, role: schema.users.role })
    .from(schema.facultyAssignments)
    .innerJoin(schema.facultyProfiles, eq(schema.facultyAssignments.facultyId, schema.facultyProfiles.id))
    .innerJoin(schema.users, eq(schema.facultyProfiles.userId, schema.users.id))
    .where(and(eq(schema.facultyAssignments.teamId, teamId), eq(schema.users.status, 'ACTIVE')));
  return [...students, ...faculty].map((r) => ({ userId: r.userId, role: r.role as RecipientRole }));
}

/** Week label of a reporting period, for the sentence. */
export async function periodWeekNumber(tx: Tx, reportingPeriodId: string): Promise<string | undefined> {
  const [p] = await tx.select({ weekNumber: schema.reportingPeriods.weekNumber }).from(schema.reportingPeriods).where(eq(schema.reportingPeriods.id, reportingPeriodId)).limit(1);
  return p?.weekNumber;
}

/**
 * Persist the domain event and one notification per recipient, inside the caller's transaction. If that transaction rolls
 * back, so do these rows. Returns the notifications actually created (a dedupe hit creates nothing).
 */
export async function recordDomainEvent(tx: Tx, input: DomainEventInput): Promise<NotificationRow[]> {
  const [team] = await tx.select({ name: schema.teams.name }).from(schema.teams).where(eq(schema.teams.id, input.teamId)).limit(1);
  if (!team) throw new Error('recordDomainEvent: unknown team');
  const actorName = await actorDisplayName(tx, input.actorUserId);

  const [event] = await tx.insert(schema.domainEvents).values({
    type: input.type,
    actorUserId: input.actorUserId,
    actorDisplayName: actorName,
    teamId: input.teamId,
    entityType: input.entityType,
    entityId: input.entityId,
    payload: input.payload,
  }).returning({ id: schema.domainEvents.id });
  if (!event) throw new Error('recordDomainEvent: event insert returned no row');

  const recipients = selectRecipients(input.actorUserId, await teamCandidates(tx, input.teamId));
  if (recipients.length === 0) return [];

  const metadata = { teamId: input.teamId, teamName: team.name, ...input.payload };
  const rows = recipients.map((r) => {
    const text = describeNotification(input.type, { actor: actorName, teamName: team.name, payload: input.payload }, r.role);
    return {
      recipientUserId: r.userId,
      type: input.type,
      title: text.title,
      body: text.body,
      actorUserId: input.actorUserId,
      actorDisplayName: actorName,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata,
      sourceEventId: event.id,
      dedupeKey: dedupeKeyFor(input.type, input.occurrenceKey),
    };
  });
  return tx.insert(schema.notifications).values(rows)
    .onConflictDoNothing({ target: [schema.notifications.recipientUserId, schema.notifications.dedupeKey] })
    .returning();
}

/**
 * Like `recordDomainEvent`, but for one named recipient instead of the team's members (used when only the requester
 * should hear, e.g. the faculty who asked for a team change). Same transaction and dedupe guarantees.
 */
export async function recordDirectNotification(tx: Tx, input: DomainEventInput & { recipientUserId: string; recipientRole: RecipientRole }): Promise<NotificationRow[]> {
  const [team] = await tx.select({ name: schema.teams.name }).from(schema.teams).where(eq(schema.teams.id, input.teamId)).limit(1);
  if (!team) throw new Error('recordDirectNotification: unknown team');
  const actorName = await actorDisplayName(tx, input.actorUserId);
  const [event] = await tx.insert(schema.domainEvents).values({
    type: input.type, actorUserId: input.actorUserId, actorDisplayName: actorName, teamId: input.teamId,
    entityType: input.entityType, entityId: input.entityId, payload: input.payload,
  }).returning({ id: schema.domainEvents.id });
  if (!event) throw new Error('recordDirectNotification: event insert returned no row');
  const text = describeNotification(input.type, { actor: actorName, teamName: team.name, payload: input.payload }, input.recipientRole);
  return tx.insert(schema.notifications).values({
    recipientUserId: input.recipientUserId, type: input.type, title: text.title, body: text.body,
    actorUserId: input.actorUserId, actorDisplayName: actorName, entityType: input.entityType, entityId: input.entityId,
    metadata: { teamId: input.teamId, teamName: team.name, ...input.payload }, sourceEventId: event.id,
    dedupeKey: dedupeKeyFor(input.type, input.occurrenceKey),
  }).onConflictDoNothing({ target: [schema.notifications.recipientUserId, schema.notifications.dedupeKey] }).returning();
}

/** Live delivery. Called only after the transaction committed; never throws (the rows are already durable). */
export function publishNotifications(rows: readonly NotificationRow[]): void {
  for (const n of rows) {
    try {
      notificationHub.publish(n.recipientUserId, { type: 'notification', notification: toNotificationDto(n) });
    } catch (error) {
      logger.error('notification_publish_failed', { notification: n.id, error });
    }
  }
}

export type Emit = (event: DomainEventInput) => Promise<void>;

/**
 * `db.transaction` plus event emission. `emit` records inside the transaction; live delivery happens only once the
 * transaction has committed, so a rollback leaves neither rows nor pushes, and the WebSocket is never a dependency of the
 * mutation (publishing cannot throw into the caller).
 */
export async function transactionWithEvents<T>(fn: (tx: Tx, emit: Emit) => Promise<T>): Promise<T> {
  const created: NotificationRow[] = [];
  const result = await db.transaction(async (tx) => fn(tx, async (event) => {
    created.push(...(await recordDomainEvent(tx, event)));
  }));
  publishNotifications(created);
  return result;
}
