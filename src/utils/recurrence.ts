/**
 * Recurring events.
 *
 * A recurring event is not one record that repeats. It is a set of ordinary events,
 * one per date, so each date can carry its own flyer, description and RSVP count,
 * and each one shows up as its own card. Nothing is stored to tie them together:
 * events that share a normalized title are a series. That is deliberate. Any new
 * field on an event has to be threaded through five allow-lists in the portal, and
 * a series marker would have been the first thing an old record could not have.
 *
 * All dates are YYYY-MM-DD strings and all arithmetic is done in UTC, so a date
 * never shifts a day because of the browser's timezone.
 */

export type RepeatRule = 'none' | 'weekly' | 'biweekly' | 'monthly-weekday' | 'monthly-last' | 'monthly-date';

/** The most dates one run can create. The save route allows 30 requests a minute. */
export const MAX_REPEAT_COUNT = 20;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const ORDINALS = ['1st', '2nd', '3rd', '4th'];
const ORDINALS_ES = ['1.er', '2.o', '3.er', '4.o'];

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

const parse = (value: string): { y: number; m: number; d: number } | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
};

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const weekdayOf = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/** Adds whole days to a date. Used for weekly steps and for moving an end date. */
export function addDays(value: string, days: number): string {
  const p = parse(value);
  if (!p) return value;
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** Whole days from a to b. */
export function daysBetween(a: string, b: string): number {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 0;
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
}

/**
 * Which occurrence of its weekday a date is within its month: 1 to 4, or 'last' for
 * a date in the fifth week. A fifth Saturday does not exist in most months, so
 * "monthly on the 5th Saturday" would skip months; it becomes "the last Saturday".
 * A fourth Saturday stays the 4th even when it is also the last one that month.
 * Someone who means "the last Saturday" picks that rule on its own.
 */
export function weekdayPosition(value: string): { weekday: number; n: number | 'last' } | null {
  const p = parse(value);
  if (!p) return null;
  const n = Math.ceil(p.d / 7);
  return { weekday: weekdayOf(p.y, p.m, p.d), n: n >= 5 ? 'last' : n };
}

function nthWeekday(y: number, m: number, weekday: number, n: number | 'last'): string {
  if (n === 'last') {
    const lastDay = daysInMonth(y, m);
    const back = (weekdayOf(y, m, lastDay) - weekday + 7) % 7;
    return iso(y, m, lastDay - back);
  }
  const first = (weekday - weekdayOf(y, m, 1) + 7) % 7;
  return iso(y, m, 1 + first + (n - 1) * 7);
}

/**
 * The dates a repeat creates, the start date first. `count` is the total number of
 * events including the first, so a count of 4 on a weekly rule is four Saturdays.
 * A monthly same-date repeat on the 31st lands on the last day of shorter months.
 */
export function repeatDates(start: string, rule: RepeatRule, count: number): string[] {
  const p = parse(start);
  const total = Math.max(1, Math.min(Math.floor(count) || 1, MAX_REPEAT_COUNT));
  if (!p || rule === 'none') return p ? [start.slice(0, 10)] : [];

  const out: string[] = [];
  if (rule === 'weekly' || rule === 'biweekly') {
    const step = rule === 'weekly' ? 7 : 14;
    for (let i = 0; i < total; i++) out.push(addDays(start, i * step));
    return out;
  }

  const pos = weekdayPosition(start);
  for (let i = 0; i < total; i++) {
    const monthIndex = p.m - 1 + i;
    const y = p.y + Math.floor(monthIndex / 12);
    const m = (monthIndex % 12) + 1;
    if (rule === 'monthly-date') {
      out.push(iso(y, m, Math.min(p.d, daysInMonth(y, m))));
    } else if (rule === 'monthly-last') {
      out.push(nthWeekday(y, m, weekdayOf(p.y, p.m, p.d), 'last'));
    } else if (pos) {
      out.push(nthWeekday(y, m, pos.weekday, pos.n));
    }
  }
  return out;
}

/** A plain description of the rule for the admin form, e.g. "Monthly on the 1st Saturday". */
export function repeatLabel(start: string, rule: RepeatRule, lang: 'en' | 'es' = 'en'): string {
  const es = lang === 'es';
  const p = parse(start);
  if (!p || rule === 'none') return es ? 'No se repite' : 'Does not repeat';
  const weekday = weekdayOf(p.y, p.m, p.d);
  if (rule === 'weekly') return es ? `Cada semana el ${WEEKDAYS_ES[weekday]}` : `Every week on ${WEEKDAYS[weekday]}`;
  if (rule === 'biweekly') return es ? `Cada 2 semanas el ${WEEKDAYS_ES[weekday]}` : `Every 2 weeks on ${WEEKDAYS[weekday]}`;
  if (rule === 'monthly-date') return es ? `Cada mes el dia ${p.d}` : `Monthly on the ${p.d}${ordinalSuffix(p.d)}`;
  const pos = weekdayPosition(start);
  if (!pos) return '';
  if (rule === 'monthly-last' || pos.n === 'last') return es ? `Cada mes, el ultimo ${WEEKDAYS_ES[weekday]}` : `Monthly on the last ${WEEKDAYS[weekday]}`;
  return es
    ? `Cada mes, el ${WEEKDAYS_ES[weekday]} ${ORDINALS_ES[pos.n - 1]}`
    : `Monthly on the ${ORDINALS[pos.n - 1]} ${WEEKDAYS[weekday]}`;
}

function ordinalSuffix(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return 'th';
  return ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] || 'th';
}

/** "Saturday, December 5, 2026" for a YYYY-MM-DD date, in English. */
export function longDate(value: string): string {
  const p = parse(value);
  if (!p) return value;
  return new Date(Date.UTC(p.y, p.m - 1, p.d, 12)).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

// ---- Series: events that share a title ----

/**
 * The key two events share when they are the same recurring event. Case, spacing,
 * punctuation at the ends and a trailing "(Copy)" from the duplicate button do not
 * make a different event.
 */
export function seriesKey(title: string): string {
  return String(title || '')
    .toLowerCase()
    .replace(/\(copy\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-:|.]+|[\s\-:|.]+$/g, '')
    .trim();
}

interface Dated {
  id: string;
  title: string;
  date: string;
}

/** Every event grouped by series key, each group sorted by date. Built once per list. */
export function buildSeriesIndex<T extends Dated>(events: T[]): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const event of events) {
    const key = seriesKey(event.title);
    if (!key || !event.date) continue;
    const group = index.get(key);
    if (group) group.push(event);
    else index.set(key, [event]);
  }
  for (const group of index.values()) group.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return index;
}

/** The dates of the series this event belongs to, or an empty list when it stands alone. */
export function seriesFor<T extends Dated>(index: Map<string, T[]>, event: { title: string }): T[] {
  const group = index.get(seriesKey(event.title));
  return group && group.length >= 2 ? group : [];
}
