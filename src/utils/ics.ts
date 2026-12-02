/**
 * "Save to Calendar" files, built in one place.
 *
 * There used to be two builders. One assumed daylight time all year, so every
 * winter event was saved an hour early, and it opened a data: URL on iPhone,
 * which iOS Safari refuses to open, so the button did nothing there.
 */

export interface IcsEvent {
  id: string;
  date: string;
  endDate?: string;
  time?: string;
  title: string;
  description?: string;
  location?: string;
}

/** Minutes after midnight for every clock time in a string such as "7:00 PM–8:00 PM PT". */
export const clockTimes = (value: string): number[] => {
  const cleaned = String(value || '')
    .replace(/([ap])\.\s*m\./gi, '$1m')
    .replace(/ /g, ' ');
  const found = cleaned.match(/\d{1,2}(?::\d{2})?\s*[ap]m/gi) || [];
  return found.map((t) => {
    const m = t.match(/(\d{1,2})(?::(\d{2}))?\s*([ap])m/i)!;
    let h = parseInt(m[1], 10) % 12;
    if (m[3].toLowerCase() === 'p') h += 12;
    return h * 60 + (m[2] ? parseInt(m[2], 10) : 0);
  });
};

/** Hours Los Angeles is behind UTC on a given day: 7 in daylight time, 8 otherwise. */
const pacificHoursBehind = (day: string): number => {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'short' })
      .formatToParts(new Date(`${day}T12:00:00Z`))
      .find((p) => p.type === 'timeZoneName')?.value;
    return name === 'PDT' ? 7 : 8;
  } catch {
    return 8;
  }
};

const stamp = (d: Date): string => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

const utcStamp = (day: string, minutes: number): string => {
  const [y, m, d] = day.split('-').map(Number);
  return stamp(new Date(Date.UTC(y, m - 1, d, pacificHoursBehind(day), minutes)));
};

const escapeText = (v: string): string =>
  String(v || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');

export const buildIcs = (event: IcsEvent, now: Date = new Date()): string => {
  const day = (event.date || '').split('T')[0];
  const lastDay = (event.endDate || '').split('T')[0];
  const times = clockTimes(event.time || '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Health Matters Clinic//Event Finder//EN',
    'BEGIN:VEVENT',
    `UID:${event.id}@healthmatters.clinic`,
    `DTSTAMP:${stamp(now)}`,
  ];

  if (times.length) {
    const start = times[0];
    let end = times.length > 1 ? times[times.length - 1] : start + 120;
    if (end <= start) end += 24 * 60;
    lines.push(`DTSTART:${utcStamp(day, start)}`, `DTEND:${utcStamp(day, end)}`);
    // A run of days repeats at the same hours each day.
    if (lastDay > day) {
      const days = Math.round((Date.parse(lastDay) - Date.parse(day)) / 86400000) + 1;
      lines.push(`RRULE:FREQ=DAILY;COUNT=${days}`);
    }
  } else {
    // No readable time: an all-day entry, rather than an hour nobody announced.
    const after = new Date(`${lastDay > day ? lastDay : day}T00:00:00Z`);
    after.setUTCDate(after.getUTCDate() + 1);
    lines.push(
      `DTSTART;VALUE=DATE:${day.replace(/-/g, '')}`,
      `DTEND;VALUE=DATE:${after.toISOString().slice(0, 10).replace(/-/g, '')}`
    );
  }

  lines.push(
    `SUMMARY:${escapeText(event.title)}`,
    `DESCRIPTION:${escapeText(event.description || '')}`,
    `LOCATION:${escapeText(event.location || '')}`,
    'END:VEVENT',
    'END:VCALENDAR'
  );
  return lines.join('\r\n');
};

export const downloadIcs = (event: IcsEvent): void => {
  const blob = new Blob([buildIcs(event)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${event.title.replace(/[^a-z0-9]+/gi, '-')}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Revoked later: iOS reads the file after the click handler has returned.
  setTimeout(() => URL.revokeObjectURL(url), 30000);
};
