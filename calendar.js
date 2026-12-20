// Writes an iCalendar (.ics) file that the iPhone's Calendar app can read. Pure text building: nothing goes online.
import { addDays, toDate, ymd } from './logic.js';

const stamp = (date, time) => `${date.replaceAll('-', '')}T${time.replace(':', '')}00`; // no time zone: 5 PM stays 5 PM wherever you are
const utc = d => `${d.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
const escape = s => s.replace(/\\/g, '\\\\').replace(/[;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');

// The format allows 75 bytes a line. Hindi letters and emoji take several bytes each and must not be cut in half.
function fold(line) {
  const out = [], bytes = c => new TextEncoder().encode(c).length;
  let part = '', size = 0;
  for (const c of line) {
    if (size + bytes(c) > 75) { out.push(part); part = ' '; size = 1; }
    part += c;
    size += bytes(c);
  }
  return [...out, part].join('\r\n');
}

const monthDay = t => t.anchorDay || toDate(t.date).getDate();
function rule(t) {
  if (t.repeat === 'daily') return 'FREQ=DAILY';
  if (t.repeat === 'weekdays') return 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
  if (t.repeat === 'weekly') return 'FREQ=WEEKLY';
  const day = monthDay(t);
  if (day <= 28) return `FREQ=MONTHLY;BYMONTHDAY=${day}`;
  // The 31st becomes the last day of a shorter month, as in the app.
  return `FREQ=MONTHLY;BYMONTHDAY=${[28, 29, 30, 31].filter(d => d <= day)};BYSETPOS=-1`;
}

function event(t, now) {
  const lines = ['BEGIN:VEVENT', `UID:${escape(t.id)}@my-daily-room`, `DTSTAMP:${utc(now)}`, `LAST-MODIFIED:${utc(now)}`, `SEQUENCE:${Math.floor(now / 6e4)}`, `SUMMARY:${escape(t.title)}`];
  if (t.time) {
    const end = new Date(+toDate(t.date, t.time) + 18e5);
    lines.push(`DTSTART:${stamp(t.date, t.time)}`, `DTEND:${stamp(ymd(end), end.toTimeString().slice(0, 5))}`);
  } else lines.push(`DTSTART;VALUE=DATE:${t.date.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${addDays(t.date, 1).replaceAll('-', '')}`);
  if (t.repeat !== 'none') lines.push(`RRULE:${rule(t)}`);
  if (t.notes.trim()) lines.push(`DESCRIPTION:${escape(t.notes)}`);
  if (t.remind) {
    const minutes = (t.time ? 0 : 540) - t.remind; // a day with no time counts from 9 AM
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escape(t.title)}`, `TRIGGER:${minutes < 0 ? '-' : ''}PT${Math.abs(minutes)}M`, 'END:VALARM');
  }
  return [...lines, 'END:VEVENT'];
}

export const calendarFile = (tasks, now = new Date()) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//My Daily Room//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
  ...tasks.flatMap(t => event(t, now)), 'END:VCALENDAR', ''].map(fold).join('\r\n');

// A one-off event at the snooze time, with its own id, so it never replaces or repeats the task's own event.
export const snoozeFile = (tasks, until, now = new Date()) => {
  const at = new Date(until), date = ymd(at), time = at.toTimeString().slice(0, 5);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//My Daily Room//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    ...tasks.flatMap(t => event({ ...t, id: `${t.id}-snooze-${until}`, title: `Snoozed: ${t.title}`, date, time, repeat: 'none', remind: '0', notes: t.notes || '' }, now)),
    'END:VCALENDAR', ''].map(fold).join('\r\n');
};

export const upcoming = (tasks, now = new Date()) => [...tasks].filter(t => !t.done && t.date && (t.repeat !== 'none' || t.date >= ymd(now)));

// Changes only when the calendar's copy would be wrong. Ticking a repeating task just moves it along its own pattern.
export const calendarKey = t => JSON.stringify([t.title, t.notes, t.time, t.remind, t.repeat,
  { none: t.date, weekly: toDate(t.date).getDay(), monthly: monthDay(t) }[t.repeat] ?? '']);
