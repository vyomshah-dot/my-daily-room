// My Daily Room widgets, for the free app Scriptable. Name this script exactly: Daily Room
// It also sends the reminders you chose, even while My Daily Room is closed. Run it from the app again after changes.
// It has no internet code. It only shows the last copy of your list that My Daily Room handed over on this phone.
// Widget parameter (touch and hold a widget, Edit Widget): today, next, week, deadlines, progress or note.

const fm = FileManager.local();
const path = fm.joinPath(fm.documentsDirectory(), 'daily-room.json');
const VIEWS = ['today', 'next', 'week', 'deadlines', 'progress', 'note'];

const color = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const BG = color('#ffffff', '#1c2522'), INK = color('#16211e', '#edf3f0'), SOFT = color('#56635f', '#a3b1ac');
const ACCENT = color('#14604f', '#7fd1ba'), BAD = color('#ae2318', '#ff9d92'), PALE = color('#dcebe6', '#23413a');

// ---- Data: tasks are [title, date, time, type, priority] ----
const now = new Date();
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toDate = (date, time) => { const [y, m, d] = date.split('-').map(Number), [h, n] = (time || '00:00').split(':').map(Number); return new Date(y, m - 1, d, h, n); };
const today = ymd(now);
const daysUntil = date => Math.round((toDate(date) - toDate(today)) / 864e5);
const clock = time => toDate(today, time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function readSaved() {
  try { return JSON.parse(fm.readString(path)); } catch { return null; }
}
function sort(data) {
  const tasks = data.tasks.map(([title, date, time, type, priority]) => {
    const days = date ? daysUntil(date) : null;
    return { title, date, time, type, priority, days, late: date && (days < 0 || (days === 0 && time && toDate(date, time) < now)) };
  }).sort((a, b) => `${a.date || '9'} ${a.time || '99'}`.localeCompare(`${b.date || '9'} ${b.time || '99'}`));
  return {
    tasks, late: tasks.filter(t => t.late), due: tasks.filter(t => t.days === 0 && !t.late), coming: tasks.filter(t => t.days > 0),
    done: data.day === today ? data.done : 0, note: data.note, at: new Date(data.at),
  };
}
function dayName(t) {
  if (t.days === 0) return 'Today';
  if (t.days === 1) return 'Tomorrow';
  if (t.days === -1) return 'Yesterday';
  return toDate(t.date).toLocaleDateString([], t.days > 1 && t.days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' });
}
const when = t => (t.date ? dayName(t) + (t.time ? `, ${clock(t.time)}` : '') : 'No date');

// ---- Drawing helpers ----
function text(box, words, size, tint, bold, lines = 1) {
  const el = box.addText(String(words));
  el.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  if (tint) el.textColor = tint;
  el.lineLimit = lines;
  el.minimumScaleFactor = lines === 1 && size > 20 ? 0.6 : 1;
  return el;
}
function column(box, spacing = 2) { const s = box.addStack(); s.layoutVertically(); s.spacing = spacing; return s; }
function header(box, title, d) {
  const row = box.addStack();
  text(row, title, 13, ACCENT, true);
  row.addSpacer();
  // A widget shows the last handover, so say so once that copy is over a day old.
  if (now - d.at > 864e5) text(row, `From ${d.at.toLocaleDateString([], { day: 'numeric', month: 'short' })}`, 11, SOFT);
  box.addSpacer(6);
}
function rows(box, list, max, label = when) {
  list.slice(0, max).forEach((t, i) => {
    if (i) box.addSpacer(5);
    const row = box.addStack();
    row.centerAlignContent();
    const mark = row.addStack();
    mark.size = new Size(4, 28);
    mark.cornerRadius = 2;
    mark.backgroundColor = t.late || t.priority === 'high' ? BAD : ACCENT;
    row.addSpacer(8);
    const words = column(row, 0);
    text(words, t.title, 14, INK, t.priority === 'high');
    text(words, (t.late ? 'Overdue: ' : '') + label(t), 11, t.late ? BAD : SOFT);
    row.addSpacer();
  });
}
function empty(box, words) { box.addSpacer(); text(box, words, 15, SOFT, false, 3); box.addSpacer(); }
function ring(share, size) {
  const c = new DrawContext(), line = size * 0.12, r = (size - line) / 2, mid = size / 2;
  c.size = new Size(size, size);
  c.opaque = false;
  c.respectScreenScale = true;
  c.setLineWidth(line);
  const arc = (part, tint) => {
    const p = new Path(), steps = Math.max(2, Math.round(90 * part));
    p.addLines(Array.from({ length: steps + 1 }, (_, i) => { const a = (i / steps) * part * 2 * Math.PI - Math.PI / 2; return new Point(mid + r * Math.cos(a), mid + r * Math.sin(a)); }));
    c.setStrokeColor(tint);
    c.addPath(p);
    c.strokePath();
  };
  arc(1, new Color('#8a9a94', 0.3));
  if (share > 0) arc(Math.min(1, share), new Color('#2a9a80'));
  return c.getImage();
}

// ---- The widgets ----
const draw = {
  today(w, d, size) {
    const all = [...d.late, ...d.due];
    if (size === 'small') {
      header(w, 'Today', d);
      text(w, all.length, 32, d.late.length ? BAD : INK, true);
      text(w, d.late.length ? `${d.late.length} overdue, ${d.due.length} due` : all.length ? 'due today' : 'All clear', 13, SOFT);
      w.addSpacer();
      const first = all[0] || d.coming[0];
      if (first) { text(w, first.title, 13, INK, true, 2); text(w, when(first), 11, first.late ? BAD : SOFT); }
      return;
    }
    const max = size === 'medium' ? 3 : 7, list = [...all, ...d.coming];
    header(w, all.length ? `Today: ${all.length} to do` : 'Today: all clear', d);
    if (!list.length) return empty(w, 'Nothing planned.');
    rows(w, list, max);
    w.addSpacer();
    if (size !== 'medium' && list.length > max) text(w, `${list.length - max} more in the app`, 11, SOFT);
  },
  next(w, d, size) {
    header(w, 'Next up', d);
    const t = [...d.due, ...d.coming][0];
    if (!t) return empty(w, d.late.length ? `${d.late.length} overdue` : 'Nothing coming up.');
    text(w, t.title, size === 'small' ? 17 : 22, INK, true, size === 'small' ? 3 : 2);
    w.addSpacer();
    if (t.time && t.days <= 1) { // counts down by itself
      const live = w.addDate(toDate(t.date, t.time));
      live.applyRelativeStyle();
      live.font = Font.boldSystemFont(15);
      live.textColor = ACCENT;
      live.lineLimit = 1;
      live.minimumScaleFactor = 0.7;
    }
    text(w, when(t), 12, SOFT);
  },
  week(w, d, size) {
    header(w, 'Next 7 days', d);
    const days = Array.from({ length: 7 }, (_, i) => d.tasks.filter(t => (i === 0 ? t.late || t.days === 0 : t.days === i)).length);
    const most = Math.max(1, ...days), tall = size === 'small' ? 48 : size === 'medium' ? 58 : 190, wide = size === 'small' ? 12 : 26;
    w.addSpacer();
    const chart = w.addStack();
    chart.bottomAlignContent();
    days.forEach((n, i) => {
      if (i) chart.addSpacer();
      const c = column(chart, 3);
      const centred = draw => { const s = c.addStack(); s.size = new Size(wide, 0); s.addSpacer(); draw(s); s.addSpacer(); };
      centred(s => text(s, n || ' ', 11, INK, true));
      const bar = c.addStack();
      bar.size = new Size(wide, n ? Math.max(8, Math.round((tall * n) / most)) : 4);
      bar.cornerRadius = 3;
      bar.backgroundColor = !n ? PALE : i === 0 && d.late.length ? BAD : ACCENT;
      bar.addSpacer();
      const name = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i).toLocaleDateString([], { weekday: size === 'small' ? 'narrow' : 'short' });
      centred(s => text(s, name, size === 'small' ? 10 : 11, i ? SOFT : INK, !i));
    });
  },
  deadlines(w, d, size) {
    header(w, 'Deadlines', d);
    const list = d.tasks.filter(t => t.type === 'deadline' && t.date), left = t => (t.late ? dayName(t) : t.days === 0 ? 'Due today' : `${t.days} ${t.days === 1 ? 'day' : 'days'} left`);
    if (!list.length) return empty(w, 'No deadlines.');
    rows(w, list, size === 'large' ? 8 : 3, left);
    w.addSpacer();
  },
  progress(w, d, size) {
    const total = d.done + d.late.length + d.due.length, side = size === 'large' ? 200 : 72;
    header(w, 'Done today', d);
    w.addSpacer();
    const row = w.addStack();
    row.addSpacer();
    const picture = row.addImage(ring(total ? d.done / total : 0, side));
    picture.imageSize = new Size(side, side);
    row.addSpacer();
    w.addSpacer();
    const label = text(w, total ? `${d.done} of ${total}` : 'Nothing due today', 14, INK, true);
    label.centerAlignText();
  },
  note(w, d, size) {
    header(w, 'Latest note', d);
    if (!d.note) return empty(w, 'No notes yet.');
    text(w, d.note[0], 14, INK, false, size === 'large' ? 14 : 4);
    w.addSpacer();
    text(w, new Date(d.note[1]).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }), 11, SOFT);
  },
  // Lock Screen: the iPhone picks the colours.
  accessoryCircular(w, d) {
    const n = d.late.length + d.due.length;
    w.addAccessoryWidgetBackground = true;
    text(w, n, 22, null, true).centerAlignText();
    text(w, n ? 'to do' : 'clear', 10).centerAlignText();
  },
  accessoryRectangular(w, d) {
    const t = d.late[0] || d.due[0] || d.coming[0];
    text(w, t ? (t.late ? 'Overdue' : when(t)) : 'My Daily Room', 12);
    text(w, t ? t.title : 'All clear', 15, null, true, 2);
  },
  accessoryInline(w, d) {
    const t = d.late[0] || d.due[0] || d.coming[0];
    text(w, t ? `${t.late ? 'Overdue' : t.time ? clock(t.time) : dayName(t)}: ${t.title}` : 'All clear', 12);
  },
};

function build(view, family) {
  const w = new ListWidget(), saved = readSaved(), lock = family.startsWith('accessory');
  if (!lock) w.backgroundColor = BG;
  w.url = URLScheme.forRunningScript();
  if (!saved) text(w, lock ? 'Open the app' : 'In My Daily Room, open More and tap Update widgets.', lock ? 12 : 14, lock ? null : INK, false, 4);
  else {
    const d = sort(saved);
    if (lock) draw[family](w, d);
    else draw[view](w, d, family === 'small' || family === 'medium' ? family : 'large');
    // Ask to be redrawn when the next task falls due, at midnight, or in 30 minutes. iOS decides the exact moment.
    const times = d.due.filter(t => t.time).map(t => +toDate(t.date, t.time) + 1000);
    const midnight = +new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    w.refreshAfterDate = new Date(Math.min(midnight, now.getTime() + 18e5, ...times));
  }
  return w;
}

// Replaces every reminder set by an earlier handover, so none arrive twice. alerts are [place in tasks, when, due, silent], in minutes.
async function setReminders(data) {
  const old = (await Notification.allPending()).map(n => n.identifier).filter(i => i.startsWith('daily-room-'));
  await Notification.removePending(old);
  for (const [i, [place, at, due, silent]] of (data.alerts || []).entries()) {
    if (at * 6e4 <= Date.now()) continue;
    const [title, , time] = data.tasks[place], day = { weekday: 'short', day: 'numeric', month: 'short' }, n = new Notification();
    n.identifier = `daily-room-${i}`;
    n.title = title;
    n.body = `Due ${new Date(due * 6e4).toLocaleString([], time ? { ...day, hour: 'numeric', minute: '2-digit' } : day)}`;
    n.sound = silent ? null : 'default';
    n.threadIdentifier = 'daily-room';
    n.openURL = URLScheme.forRunningScript();
    n.setTriggerDate(new Date(at * 6e4));
    await n.schedule();
  }
}

async function say(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction('OK');
  await a.presentAlert();
}

if (config.runsInWidget) {
  const asked = String(args.widgetParameter || '').trim().toLowerCase();
  Script.setWidget(build(VIEWS.includes(asked) ? asked : 'today', config.widgetFamily || 'small'));
} else {
  const sent = args.queryParameters.data;
  let ok = true, data;
  if (sent) {
    try {
      data = JSON.parse(sent);
      if (data.v !== 1 || !Array.isArray(data.tasks)) throw new Error('not a list');
      sort(data); // proves it can be read before it replaces the last good copy
      fm.writeString(path, sent);
    } catch (error) {
      ok = false;
      await say('Widgets not updated', `The list could not be read. Your app is not affected. (${error.message})`);
    }
  }
  if (ok && data) {
    try { await setReminders(data); } catch (error) { await say('Reminders not set', `Your widgets are up to date. Check that Scriptable may send notifications. (${error.message})`); }
  }
  if (ok) await build('today', 'large').presentLarge(); // shows the list, so you can see what the widgets now have
}
Script.complete();
