import { describe, expect, it } from 'vitest';
import {
  calendarDateToKey, clampInt, dateKeyToIso, formatDateKey, formatDateOnly, formatDateTimeLocal, formatWeekDeadline,
  formatWeekLabel, formatWeekRange, isoToLocalParts, keyToCalendarDate, localPartsToIso, parseDateKey, timeZoneLabel,
} from '@/lib/datetime';

describe('date keys', () => {
  it('parses real dates and rejects impossible ones', () => {
    expect(parseDateKey('2030-02-28')).toEqual({ y: 2030, m: 2, d: 28 });
    expect(parseDateKey('2030-01-05T10:00:00Z')).toEqual({ y: 2030, m: 1, d: 5 });
    expect(parseDateKey('2030-02-30')).toBeNull();
    expect(parseDateKey('2030-13-01')).toBeNull();
    expect(parseDateKey('nope')).toBeNull();
    expect(parseDateKey('')).toBeNull();
    expect(parseDateKey(null)).toBeNull();
    expect(parseDateKey(undefined)).toBeNull();
  });
  it('accepts a leap day only in a leap year', () => {
    expect(parseDateKey('2032-02-29')).not.toBeNull();
    expect(parseDateKey('2031-02-29')).toBeNull();
  });
  it('formats and converts', () => {
    expect(formatDateKey({ y: 2030, m: 1, d: 5 })).toBe('2030-01-05');
    expect(formatDateKey({ y: 99, m: 1, d: 5 })).toBe('0099-01-05');
    expect(dateKeyToIso({ y: 2030, m: 1, d: 5 })).toBe('2030-01-05T00:00:00.000Z');
  });
  it('round-trips through a local calendar date', () => {
    const key = { y: 2030, m: 12, d: 31 };
    const back = calendarDateToKey(keyToCalendarDate(key));
    expect(back).toEqual(key);
  });
});

describe('display formats', () => {
  it('formats date-only values from UTC parts', () => {
    expect(formatDateOnly('2030-01-01T00:00:00.000Z')).toBe('01 Jan 2030');
    expect(formatDateOnly('garbage')).toBe('');
    expect(formatDateOnly(null)).toBe('');
  });
  it('labels the time zone', () => {
    const label = timeZoneLabel(new Date('2030-06-01T00:00:00Z'));
    expect(label).toMatch(/UTC[+-]\d/);
    expect(timeZoneLabel()).toMatch(/UTC/);
  });
  it('formats a local datetime or an empty string', () => {
    expect(formatDateTimeLocal('2030-01-01T10:00:00.000Z')).toMatch(/\d{2} \w{3} 2030, \d{2}:\d{2} .*UTC/);
    expect(formatDateTimeLocal('bad')).toBe('');
    expect(formatDateTimeLocal(null)).toBe('');
  });
  it('formats week labels, ranges and deadlines', () => {
    expect(formatWeekLabel(3)).toBe('Week 3');
    expect(formatWeekRange('2030-01-03T00:00:00.000Z', '2030-01-09T00:00:00.000Z')).toBe('03 Jan 2030 to 09 Jan 2030');
    const end = '2030-01-09T00:00:00.000Z';
    expect(formatWeekDeadline(end, Date.parse('2030-01-01T00:00:00Z'))).toBe('Due 09 Jan 2030');
    expect(formatWeekDeadline(end, Date.parse('2030-02-01T00:00:00Z'))).toBe('Overdue (was due 09 Jan 2030)');
    expect(formatWeekDeadline('2000-01-01T00:00:00.000Z')).toMatch(/^Overdue/);
  });
});

describe('local parts', () => {
  it('round-trips an instant through local parts', () => {
    const iso = '2030-03-04T09:15:00.000Z';
    const parts = isoToLocalParts(iso)!;
    expect(localPartsToIso(parts.key, parts.hour, parts.minute)).toBe(iso);
  });
  it('returns null for missing or invalid values', () => {
    expect(isoToLocalParts(null)).toBeNull();
    expect(isoToLocalParts('')).toBeNull();
    expect(isoToLocalParts('bad')).toBeNull();
  });
});

describe('clampInt', () => {
  it('accepts in-range one or two digit values', () => {
    expect(clampInt('5', 0, 23)).toBe(5);
    expect(clampInt(' 12 ', 0, 23)).toBe(12);
    expect(clampInt('00', 0, 59)).toBe(0);
  });
  it('rejects empty, non-numeric, long and out-of-range values', () => {
    expect(clampInt('', 0, 23)).toBeNull();
    expect(clampInt('  ', 0, 23)).toBeNull();
    expect(clampInt('ab', 0, 23)).toBeNull();
    expect(clampInt('123', 0, 999)).toBeNull();
    expect(clampInt('24', 0, 23)).toBeNull();
    expect(clampInt('3', 5, 9)).toBeNull();
  });
});
