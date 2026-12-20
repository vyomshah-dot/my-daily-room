// Pure rules: dates, repeats, grouping and backup checking. No screen or storage code here.
// Dates are local "YYYY-MM-DD" and times "HH:MM", exactly what the date and time inputs return.

const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const toDate = (date, time = '00:00') => {
  const [y, m, d] = date.split('-').map(Number), [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
};
export const addDays = (date, n) => {
  const d = toDate(date);
  return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};

// The next date after both the due date and today, so ticking a long-overdue task never lands in the past.
export function nextDue(task, now = new Date()) {
  const today = ymd(now), from = task.date > today ? task.date : today;
  let next;
  if (task.repeat === 'daily') return addDays(from, 1);
  if (task.repeat === 'weekdays') {
    next = addDays(from, 1);
    while ([0, 6].includes(toDate(next).getDay())) next = addDays(next, 1);
    return next;
  }
  if (task.repeat === 'weekly') {
    next = task.date;
    do next = addDays(next, 7); while (next <= from);
    return next;
  }
  // Monthly keeps the original day, so the 31st goes 28 Feb, then back to 31 Mar.
  const start = toDate(task.date), day = task.anchorDay || start.getDate();
  let month = start.getMonth();
  do {
    month++;
    const last = new Date(start.getFullYear(), month + 1, 0).getDate();
    next = ymd(new Date(start.getFullYear(), month, Math.min(day, last)));
  } while (next <= from);
  return next;
}

export function groupTasks(tasks, now = new Date()) {
  const today = ymd(now), time = hm(now), week = addDays(today, 7);
  const groups = { overdue: [], today: [], week: [], later: [], undated: [] };
  for (const t of tasks) {
    if (t.done) continue;
    if (!t.date) groups.undated.push(t);
    else if (t.date < today || (t.date === today && t.time && t.time < time)) groups.overdue.push(t);
    else if (t.date === today) groups.today.push(t);
    else if (t.date <= week) groups.week.push(t);
    else groups.later.push(t);
  }
  const rank = { high: 0, normal: 1, low: 2 };
  const key = t => `${t.date || ''} ${t.time || '99:99'} ${rank[t.priority]} ${t.created}`;
  for (const g of Object.values(groups)) g.sort((a, b) => (key(a) < key(b) ? -1 : 1));
  return groups;
}

// ---- Reminders ----
// A task with no time counts from 9 AM on its day.
export const remindAt = t => (t.remind && t.date ? new Date(+toDate(t.date, t.time || '09:00') - t.remind * 6e4) : null);
export const alertKey = t => [t.id, t.date, t.time, t.remind].join('|');
// Reminders whose moment has come and that are not in the alerts list yet, newest first.
export function newAlerts(tasks, list, now = new Date()) {
  const known = new Set(list.map(a => a.key));
  return [...tasks].filter(t => !t.done && remindAt(t) && remindAt(t) <= now && !known.has(alertKey(t)))
    .map(t => ({ key: alertKey(t), task: t.id, title: t.title, at: +remindAt(t), read: false })).sort((a, b) => b.at - a.at);
}
// Keeps the last 100, plus any that still belong to a task, or that reminder would come again.
export const trimAlerts = (list, tasks) => list.filter((a, i) => i < 100 || (tasks.has(a.task) && alertKey(tasks.get(a.task)) === a.key));
export function inQuiet(date, { quiet, from, to }) {
  const time = hm(date);
  return !!quiet && from !== to && (from < to ? time >= from && time < to : time >= from || time < to);
}
// The next reminders for the Scriptable app to schedule: [place in the list, when, due, silent], in minutes since 1970.
function plan(list, settings, now) {
  const out = [];
  list.forEach((t, place) => {
    if (t.snooze > now) out.push([place, t.snooze / 6e4, toDate(t.date || ymd(now), t.time || '09:00') / 6e4, inQuiet(new Date(t.snooze), settings) ? 1 : 0]); // a snoozed reminder comes back
    if (!t.remind || !t.date) return;
    let date = t.date, found = 0;
    for (let i = 0; i < 1000 && found < 14; i++) { // at most 14 of one repeating task
      const turn = { ...t, date }, at = remindAt(turn);
      if (at > now) { found++; out.push([place, at / 6e4, toDate(date, t.time || '09:00') / 6e4, inQuiet(at, settings) ? 1 : 0]); }
      if (t.repeat === 'none') break;
      date = nextDue(turn, toDate(date));
    }
  });
  // shortcut: iPhone apps can only queue a limited number (widely reported as 64), so the nearest 40 go; update again to queue more
  return out.sort((a, b) => a[1] - b[1]).slice(0, 40);
}

// The link that hands today's list to the widgets. It opens the Scriptable app on this phone; nothing goes online.
export const WIDGET_LINK = 'scriptable:///run/Daily%20Room?data=';
export function widgetData({ tasks, notes, settings = {}, pieces = [] }, now = new Date()) {
  tasks = [...tasks];
  const g = groupTasks(tasks, now), today = ymd(now), note = [...notes].sort((a, b) => b.created - a.created)[0];
  const open = [...g.overdue, ...g.today, ...g.week, ...g.later, ...g.undated];
  const list = open.map(t => [t.title.slice(0, 80), t.date, t.time, t.type, t.priority, t.remind, t.repeat]);
  const data = { v: 1, day: today, done: tasks.filter(t => [t.done, t.lastDone].some(d => d && ymd(new Date(d)) === today)).length,
    tasks: list, note: note ? [note.text.slice(0, 300), note.created] : null, alerts: plan(open, settings, now) };
  // Work room pieces due within a week join the list as deadlines, after the tasks, so reminders keep their places.
  for (const p of pieces) if (p.due && p.due <= addDays(today, 7)) list.push([`${p.title}${p.who ? ` (${p.who})` : ''}`.slice(0, 80), p.due, '', 'deadline', 'normal', '', 'none']);
  // shortcut: the link is kept under about 12,000 characters by leaving out the furthest tasks; use a shared file if lists outgrow it
  while (encodeURIComponent(JSON.stringify(data)).length > 12000 && list.length) {
    list.pop();
    data.alerts = data.alerts.filter(a => a[0] < list.length);
  }
  return data;
}

export const TYPES = ['task', 'reminder', 'deadline', 'call', 'errand'];
export const REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly'];
export const PRIORITIES = ['high', 'normal', 'low'];
export const REMINDERS = ['', '0', '5', '15', '30', '60', '120', '1440', '10080']; // minutes before
export const KINDS = ['note', 'box', 'circle', 'image', 'arrow'];

// A backup is an outside file, so only known fields with sensible values get in.
const text = v => (typeof v === 'string' ? v : '');
const oneOf = (list, v, other) => (list.includes(v) ? v : other);
const num = (v, other = 0) => (Number.isFinite(v) ? Math.max(-1e6, Math.min(1e6, v)) : other);
const stamp = v => (Number.isFinite(v) && v > 0 && v < 8e15 ? v : null);
const realDate = v => (/^\d{4}-\d\d-\d\d$/.test(v) && ymd(toDate(v)) === v ? v : '');
const realTime = v => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '');

const clean = {
  tasks(t) {
    if (!text(t.title).trim()) return null;
    const date = realDate(t.date);
    return {
      id: t.id, title: t.title, notes: text(t.notes), date, time: date && realTime(t.time),
      type: oneOf(TYPES, t.type, 'task'), repeat: date ? oneOf(REPEATS, t.repeat, 'none') : 'none',
      priority: oneOf(PRIORITIES, t.priority, 'normal'), remind: oneOf(REMINDERS, t.remind, ''),
      anchorDay: t.anchorDay >= 1 && t.anchorDay <= 31 ? Math.floor(t.anchorDay) : null,
      created: stamp(t.created) || Date.now(), done: stamp(t.done), ...(stamp(t.lastDone) && { lastDone: t.lastDone }),
      ...(stamp(t.snooze) && { snooze: t.snooze }),
      ...(Array.isArray(t.checklist) && { checklist: t.checklist.filter(c => c && text(c.text).trim()).slice(0, 100)
        .map((c, i) => ({ id: text(c.id) || `step-${i}`, text: c.text.slice(0, 300), done: c.done === true })) }),
    };
  },
  notes: n => (text(n.text).trim() ? { id: n.id, text: n.text, created: stamp(n.created) || Date.now() } : null),
  board(b) {
    if (!KINDS.includes(b.kind)) return null;
    const base = { id: b.id, kind: b.kind, x: num(b.x), y: num(b.y) };
    if (b.kind === 'arrow') return { ...base, x2: num(b.x2), y2: num(b.y2), a: text(b.a), b: text(b.b) };
    const item = { ...base, ...(text(b.noteId) && { noteId: b.noteId }), w: Math.max(60, num(b.w, 180)), h: Math.max(40, num(b.h, 120)), z: num(b.z), text: text(b.text), color: oneOf([0, 1, 2, 3, 4], b.color, 0) };
    if (b.kind !== 'image') return item;
    return /^data:image\/(jpeg|png|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(text(b.src)) ? { ...item, src: b.src } : null;
  },
};

// Version 3 adds "work": deliverables, team, releases, approvals, ideas, meetings and snippets. Only backup files carry it, never the GitHub copy.
export const makeBackup = (data, now = new Date()) =>
  JSON.stringify({ app: 'my-daily-room', version: data.work ? 3 : 2, exported: now.toISOString(), ...data });

export const WORK = {
  kinds: ['deliverable', 'person', 'release', 'approval', 'idea', 'meeting', 'snippet', 'transfer', 'show', 'shoot', 'contact', 'expense'],
  money: ['estimate', 'committed', 'paid'],
  formats: ['16:9', '9:16', '1:1', '4:5'],
  status: ['brief', 'doing', 'review', 'changes', 'approved', 'delivered'],
  verdicts: ['waiting', 'approved', 'changes', 'rejected'],
  groups: ['Supers', 'Captions', 'Hashtags', 'Replies', 'Other'],
};
const words = (v, max = 4000) => text(v).slice(0, max);
const steps = v => (Array.isArray(v) ? v.filter(c => c && text(c.text).trim()).slice(0, 50)
  .map((c, i) => ({ id: text(c.id) || `step-${i}`, text: c.text.slice(0, 200), done: c.done === true })) : []);
const strings = (v, n, max) => (Array.isArray(v) ? v.filter(x => text(x).trim()).slice(0, n).map(x => x.slice(0, max)) : []);
export function cleanWork(w) {
  if (!w || !text(w.id) || !WORK.kinds.includes(w.kind)) return null;
  const base = { id: w.id, kind: w.kind, show: words(w.show, 80), created: stamp(w.created) || Date.now() };
  const need = v => text(v).trim();
  switch (w.kind) {
    case 'deliverable': return need(w.title) && { ...base, title: words(w.title, 200), piece: words(w.piece, 40), owner: words(w.owner, 80), due: realDate(w.due),
      status: oneOf(WORK.status, w.status, 'brief'), files: words(w.files, 500), notes: words(w.notes), steps: steps(w.steps), done: stamp(w.done),
      version: Math.max(1, Math.min(999, Math.floor(num(w.version, 1)) || 1)), length: words(w.length, 30), formats: strings(w.formats, 4, 8).filter(f => WORK.formats.includes(f)), refs: words(w.refs, 1000), repeat: oneOf(['none', 'daily', 'weekly'], w.repeat, 'none'),
      feedback: Array.isArray(w.feedback) ? w.feedback.filter(x => x && text(x.text).trim()).slice(-50).map(x => ({ v: Math.max(1, Math.floor(num(x.v, 1)) || 1), text: x.text.slice(0, 1000), from: text(x.from).slice(0, 80), day: realDate(x.day) })) : [], ...(text(w.repeatOf) && { repeatOf: w.repeatOf.slice(0, 80) }), spent: Math.max(0, Math.min(1e6, Math.floor(num(w.spent)))), log: Array.isArray(w.log) ? w.log.filter(l => l && realDate(l.day) && Number.isFinite(l.min) && l.min > 0).slice(-300).map(l => ({ day: l.day, min: Math.min(1440, Math.round(l.min)) })) : [] };
    case 'person': return need(w.name) && { ...base, name: words(w.name, 80), role: words(w.role, 120), notes: words(w.notes) };
    case 'release': return need(w.title) && { ...base, title: words(w.title, 200), date: realDate(w.date), time: realDate(w.date) && realTime(w.time), platform: words(w.platform, 80), notes: words(w.notes) };
    case 'approval': return need(w.what) && { ...base, what: words(w.what, 200), to: words(w.to, 80), sent: realDate(w.sent), verdict: oneOf(WORK.verdicts, w.verdict, 'waiting'), decided: realDate(w.decided), notes: words(w.notes), ...(text(w.ref) && { ref: w.ref.slice(0, 80), v: Math.max(1, Math.floor(num(w.v, 1)) || 1) }) };
    case 'idea': return need(w.text) && { ...base, text: words(w.text), tags: strings(w.tags, 10, 30), star: w.star === true };
    case 'meeting': return need(w.title) && { ...base, title: words(w.title, 200), date: realDate(w.date), text: words(w.text, 20000), made: strings(w.made, 200, 300) };
    case 'snippet': return need(w.text) && { ...base, title: words(w.title, 80), text: words(w.text, 5000), group: oneOf(WORK.groups, w.group, 'Other'), uses: Math.max(0, Math.floor(num(w.uses))) };
    case 'transfer': return need(w.what) && { ...base, what: words(w.what, 200), direction: oneOf(['sent', 'received', 'asked'], w.direction, 'sent'), who: words(w.who, 80), via: words(w.via, 60),
      date: realDate(w.date), where: words(w.where, 500), confirmed: w.confirmed === true };
    case 'show': return need(w.name) && { ...base, name: words(w.name, 80), show: words(w.name, 80), platform: words(w.platform, 80), launch: realDate(w.launch),
      episodes: Math.max(0, Math.min(9999, Math.floor(num(w.episodes)))), colours: strings(w.colours, 12, 7).filter(c => /^#[0-9a-f]{6}$/i.test(c)),
      fonts: words(w.fonts, 300), logo: words(w.logo, 500), rules: words(w.rules, 2000), notes: words(w.notes),
      template: Array.isArray(w.template) ? w.template.filter(x => x && text(x.piece).trim()).slice(0, 20).map(x => ({ piece: x.piece.slice(0, 60), before: Math.max(0, Math.min(60, Math.floor(num(x.before)))) })) : [],
      budget: Math.max(0, num(w.budget)), currency: words(w.currency, 4) || '₹' };
    case 'contact': return need(w.name) && { ...base, name: words(w.name, 80), company: words(w.company, 80), role: words(w.role, 80), phone: words(w.phone, 30).replace(/[^\d+ ()-]/g, ''), email: words(w.email, 120), notes: words(w.notes) };
    case 'expense': return need(w.what) && { ...base, what: words(w.what, 200), amount: Math.max(0, num(w.amount)), date: realDate(w.date), to: words(w.to, 80), status: oneOf(WORK.money, w.status, 'estimate'), notes: words(w.notes) };
    case 'shoot': return need(w.title) && { ...base, title: words(w.title, 200), date: realDate(w.date), call: realTime(w.call), wrap: realTime(w.wrap), place: words(w.place, 300),
      crew: strings(w.crew, 40, 80), others: words(w.others, 1000), steps: steps(w.steps), notes: words(w.notes) };
    default: return null;
  }
}

export function readBackup(json) {
  let raw;
  try { raw = JSON.parse(json); } catch { throw new Error('This file is damaged or is not a backup.'); }
  if (raw?.app !== 'my-daily-room') throw new Error('This file is not a My Daily Room backup.');
  if (![1, 2, 3].includes(raw.version)) throw new Error('This backup came from a newer version of the app. Update the app first.');
  const out = { exported: raw.exported, skipped: 0 };
  for (const store of ['tasks', 'notes', 'board']) {
    if (!Array.isArray(raw[store])) throw new Error('This backup is incomplete.');
    const good = raw[store].map(x => (x && text(x.id) ? clean[store](x) : null)).filter(Boolean);
    out.skipped += raw[store].length - good.length;
    out[store] = good;
  }
  const noteIds = new Set(out.notes.map(n => n.id)), cards = out.board.filter(b => !b.noteId || noteIds.has(b.noteId));
  out.skipped += out.board.length - cards.length; // cards whose note is missing
  out.board = cards;
  if (Array.isArray(raw.work)) { // only in version 3 files; an older file leaves your work as it is
    const good = raw.work.map(cleanWork).filter(Boolean);
    out.skipped += raw.work.length - good.length;
    out.work = good;
  }
  return out;
}
