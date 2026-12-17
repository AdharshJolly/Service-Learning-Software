/**
 * Date and time conventions (design decision D3).
 * - Date-only values are UTC-midnight ISO strings and are displayed with UTC parts.
 * - Datetimes are ISO UTC strings and are displayed in the browser's local zone with an explicit zone label.
 * Calendar widgets work on "date keys" (YYYY-MM-DD) so no widget ever shifts a day across zones.
 */

const KEY = /^(\d{4})-(\d{2})-(\d{2})/;

export interface DateKey { y: number; m: number; d: number }

export function parseDateKey(value: string | null | undefined): DateKey | null {
  if (!value) return null;
  const hit = KEY.exec(value);
  if (!hit) return null;
  const key = { y: Number(hit[1]), m: Number(hit[2]), d: Number(hit[3]) };
  const probe = new Date(Date.UTC(key.y, key.m - 1, key.d));
  return probe.getUTCFullYear() === key.y && probe.getUTCMonth() === key.m - 1 && probe.getUTCDate() === key.d ? key : null;
}

export function formatDateKey(k: DateKey): string {
  return `${String(k.y).padStart(4, '0')}-${String(k.m).padStart(2, '0')}-${String(k.d).padStart(2, '0')}`;
}

/** Date-only value to the UTC-midnight ISO form. */
export function dateKeyToIso(k: DateKey): string {
  return new Date(Date.UTC(k.y, k.m - 1, k.d)).toISOString();
}

/** A local-calendar Date carrying the same y/m/d, for calendar widgets. */
export function keyToCalendarDate(k: DateKey): Date {
  return new Date(k.y, k.m - 1, k.d);
}

export function calendarDateToKey(d: Date): DateKey {
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
}

const dateFmtUtc = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "01 Jan 2030", from UTC parts. */
export function formatDateOnly(value: string | null | undefined): string {
  const k = parseDateKey(value);
  return k ? dateFmtUtc.format(new Date(Date.UTC(k.y, k.m - 1, k.d))) : '';
}

/** "IST (UTC+5:30)" for the given instant in the browser zone. */
export function timeZoneLabel(at: Date = new Date()): string {
  const offsetMin = -at.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const utc = `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
  let abbr = '';
  try {
    abbr = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? '';
  } catch {
    abbr = '';
  }
  // Browsers return "GMT+5:30" when no abbreviation exists; the UTC form already says that.
  return abbr && !/^(GMT|UTC)/.test(abbr) ? `${abbr} (${utc})` : utc;
}

const dateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

/** "01 Jan 2030, 14:30 IST (UTC+5:30)" in the browser zone. */
export function formatDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${dateTimeFmt.format(d)} ${timeZoneLabel(d)}`;
}

const visitTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });

/** The visit timeline uses the device's local day and clock, including at midnight. */
export function formatVisitTime(iso: string | null | undefined): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  return `${formatInstantDate(iso)} at ${visitTime.format(new Date(iso))}`;
}

const instantDateFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

/** "01 Jan 2030" for an ISO instant, in the browser zone. Empty string when missing or invalid. */
export function formatInstantDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : instantDateFmt.format(d);
}

export interface LocalParts { key: DateKey; hour: number; minute: number }

export function isoToLocalParts(iso: string | null | undefined): LocalParts | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return { key: calendarDateToKey(d), hour: d.getHours(), minute: d.getMinutes() };
}

/** Browser-local date and time fields to an ISO UTC instant. */
export function localPartsToIso(key: DateKey, hour: number, minute: number): string {
  return new Date(key.y, key.m - 1, key.d, hour, minute, 0, 0).toISOString();
}

export function clampInt(raw: string, min: number, max: number): number | null {
  if (raw.trim() === '' || !/^\d{1,2}$/.test(raw.trim())) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

/** "Week 3" for a project week number. */
export function formatWeekLabel(weekNumber: number): string {
  return `Week ${weekNumber}`;
}

/** "03 Jan to 09 Jan 2030" for a project week (start and end are ISO instants). */
export function formatWeekRange(start: string, end: string): string {
  return `${formatDateOnly(start)} to ${formatDateOnly(end)}`;
}

/** Weeks never close: a week past its end is still fillable, but a filing then shows as Late. */
export function formatWeekDeadline(end: string, now = Date.now()) {
  const date = formatDateOnly(end);
  return Date.parse(end) < now ? `Overdue (was due ${date})` : `Due ${date}`;
}
