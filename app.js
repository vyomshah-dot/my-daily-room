import { addDays, groupTasks, makeBackup, nextDue, readBackup, toDate, TYPES, ymd } from './logic.js';
import { del, loadAll, put, replaceAll } from './db.js';
import { initBoard } from './board.js';

const VERSION = 'Draft 1 (Phase 1)';
const WEEK = 7 * 864e5;
const $ = s => document.querySelector(s);
const data = { tasks: new Map(), notes: new Map(), board: new Map(), meta: new Map() };
let view = 'today', board;

// Text always goes in as text, never as HTML, so nothing typed or imported can run as code.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(Boolean));
  return el;
}

// ---- Saving ----
const failed = error => {
  console.error(error);
  toast(error?.name === 'QuotaExceededError' ? 'NOT SAVED: this device is out of space. Export a backup now.' : 'NOT SAVED: storage failed. Export a backup, then reopen the app.', null, 20000);
};
const save = (store, ...items) => { items.forEach(i => data[store].set(i.id, i)); return put(store, ...items).catch(failed); };
const remove = (store, ...ids) => { ids.forEach(id => data[store].delete(id)); return del(store, ...ids).catch(failed); };
const setMeta = (id, value) => save('meta', { id, value });
const meta = id => data.meta.get(id)?.value;

let toastTimer;
function toast(message, undo, ms = 6000) {
  const el = $('#toast'), button = $('#toast button');
  if (el.matches(':popover-open')) el.hidePopover(); // showing it again lifts it above any open sheet
  $('#toast span').textContent = message;
  button.hidden = !undo;
  button.onclick = () => { el.hidePopover(); undo(); };
  el.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.matches(':popover-open') && el.hidePopover(), ms);
}

// ---- Wording ----
const format = (date, options) => new Intl.DateTimeFormat(undefined, options).format(date);
const timeText = time => format(toDate('2000-01-01', time), { hour: 'numeric', minute: '2-digit' });
function dayText(date) {
  const today = ymd(new Date());
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  if (date === addDays(today, -1)) return 'Yesterday';
  return format(toDate(date), { weekday: 'short', day: 'numeric', month: 'short', ...(date.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }) });
}
const capital = s => s[0].toUpperCase() + s.slice(1);

// ---- Tasks ----
function toggle(task) {
  const undo = () => { save('tasks', task); render(); };
  if (task.done) save('tasks', { ...task, done: null });
  else if (task.repeat !== 'none') {
    const date = nextDue(task);
    save('tasks', { ...task, date });
    toast(`Done. Next: ${dayText(date)}`, undo);
  } else {
    save('tasks', { ...task, done: Date.now() });
    toast('Done', undo);
  }
  render();
}
function taskRow(t) {
  const facts = [t.date && dayText(t.date) + (t.time ? `, ${timeText(t.time)}` : ''), t.type !== 'task' && capital(t.type),
    t.repeat !== 'none' && `Repeats ${t.repeat}`, t.priority !== 'normal' && `${capital(t.priority)} priority`].filter(Boolean).join(' · ');
  return h('li', { class: `${t.priority} ${t.done ? 'done' : ''}` },
    h('button', { class: 'tick', 'aria-label': `${t.done ? 'Mark not done' : 'Mark done'}: ${t.title}`, onclick: () => toggle(t) }),
    h('button', { class: 'open', onclick: () => openTask(t) }, h('span', {}, t.title), facts && h('span', { class: 'meta' }, facts)));
}
const section = (title, rows, cls = '') => rows.length ? [h('h2', { class: cls }, title, h('span', {}, String(rows.length))), h('ul', { class: 'list' }, rows)] : [];

const taskSheet = $('#task-sheet'), form = $('#task-sheet form'), fields = form.elements;
let draft, isNew;
function openTask(task) {
  isNew = !task;
  draft = task ? { ...task } : { id: crypto.randomUUID(), title: '', notes: '', date: '', time: '', type: 'task', repeat: 'none', priority: 'normal', remind: '', anchorDay: null, created: Date.now(), done: null };
  $('#task-heading').textContent = isNew ? 'New task' : 'Edit task';
  $('#task-delete').hidden = isNew;
  buildPresets();
  fillTask();
  taskSheet.showModal();
  taskSheet.scrollTop = 0;
  if (isNew) fields.title.focus(); else $('#task-sheet .primary').focus();
}
function fillTask() {
  for (const f of ['title', 'date', 'time', 'remind', 'repeat', 'priority', 'notes']) if (fields[f].value !== draft[f]) fields[f].value = draft[f];
  for (const b of form.querySelectorAll('[data-set]')) b.setAttribute('aria-pressed', draft[b.dataset.set] === b.value);
}
function changeTask(changes) {
  Object.assign(draft, changes);
  if (changes.date === '') Object.assign(draft, { time: '', repeat: 'none', remind: '' }); // these need a date
  else if (!draft.date && (draft.time || draft.repeat !== 'none' || draft.remind)) draft.date = ymd(new Date());
  if ('date' in changes || !draft.anchorDay) draft.anchorDay = draft.date ? toDate(draft.date).getDate() : null;
  fillTask();
  const title = draft.title.trim() || (isNew ? '' : data.tasks.get(draft.id).title); // an existing task keeps its last title
  if (title) save('tasks', { ...draft, title });
  else if (data.tasks.has(draft.id)) remove('tasks', draft.id); // a new task whose title was cleared again
}
form.addEventListener('input', e => { if (e.target.name) changeTask({ [e.target.name]: e.target.value }); });
form.addEventListener('click', e => { const b = e.target.closest('[data-set]'); if (b) changeTask({ [b.dataset.set]: b.value }); });
taskSheet.addEventListener('close', () => {
  if (isNew && !draft.title.trim() && (draft.notes.trim() || draft.date)) toast('Not saved: the task had no title.');
  render();
});
$('#task-delete').addEventListener('click', () => {
  const gone = data.tasks.get(draft.id);
  remove('tasks', gone.id);
  taskSheet.close();
  toast('Task deleted', () => { save('tasks', gone); render(); });
});
function buildPresets() {
  const today = ymd(new Date()), day = toDate(today).getDay();
  const chip = (set, value, label) => h('button', { type: 'button', 'data-set': set, value }, label);
  $('#type-chips').replaceChildren(...TYPES.map(t => chip('type', t, capital(t))));
  $('#date-presets').replaceChildren(chip('date', today, 'Today'), chip('date', addDays(today, 1), 'Tomorrow'),
    chip('date', addDays(today, (6 - day) || 7), 'Saturday'), chip('date', addDays(today, (8 - day) % 7 || 7), 'Monday'), chip('date', '', 'No date'));
  $('#time-presets').replaceChildren(...['09:00', '13:00', '18:00', '21:00'].map(t => chip('time', t, timeText(t))), chip('time', '', 'Any time'));
}

// ---- Text sheet: used by notes and by the board ----
const textSheet = $('#text-sheet'), area = $('#text-sheet textarea');
let onText, onTextClose, onTextDelete;
function editText(heading, value, change, { close, remove: removeText } = {}) {
  [onText, onTextClose, onTextDelete] = [change, close, removeText];
  $('#text-heading').textContent = heading;
  $('#text-delete').hidden = !removeText;
  area.value = value;
  textSheet.showModal();
  area.focus();
}
area.addEventListener('input', () => onText(area.value));
textSheet.addEventListener('close', () => onTextClose?.());
$('#text-delete').addEventListener('click', () => onTextDelete());

function openNote(note = { id: crypto.randomUUID(), text: '', created: Date.now() }) {
  const saved = data.notes.has(note.id);
  editText(saved ? 'Edit note' : 'New note', note.text,
    text => text.trim() ? save('notes', { ...note, text }) : data.notes.has(note.id) && remove('notes', note.id),
    {
      close() {
        render();
        if (saved && !data.notes.has(note.id)) toast('Note deleted', () => { save('notes', note); render(); });
      },
      remove: saved && (() => { remove('notes', note.id); textSheet.close(); }),
    });
}
const newest = (a, b) => b.created - a.created;
const noteRow = n => h('li', { class: 'note' }, h('button', { class: 'open', onclick: () => openNote(n) },
  h('span', { class: 'text' }, n.text), h('span', { class: 'meta' }, format(n.created, { dateStyle: 'medium', timeStyle: 'short' }))));

// ---- Backup ----
const hasData = () => data.tasks.size + data.notes.size + data.board.size > 0;
const backupDue = () => hasData() && Date.now() - Math.max(meta('backup') || 0, meta('started') || 0) > WEEK;
async function exportBackup() {
  const json = makeBackup({ tasks: [...data.tasks.values()], notes: [...data.notes.values()], board: [...data.board.values()] });
  const name = `my-daily-room-${ymd(new Date())}`;
  // Some Safari versions may refuse to share .json, so the same content is offered as .txt. Import reads both.
  const files = [new File([json], `${name}.json`, { type: 'application/json' }), new File([json], `${name}.txt`, { type: 'text/plain' })];
  const file = matchMedia('(pointer: coarse)').matches && files.find(f => navigator.canShare?.({ files: [f] }));
  try {
    if (file) await navigator.share({ files: [file] });
    else {
      const a = h('a', { href: URL.createObjectURL(files[0]), download: files[0].name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
  } catch (error) {
    return toast(error.name === 'AbortError' ? 'Backup cancelled' : 'Backup failed. Please try again.');
  }
  await setMeta('backup', Date.now());
  render();
  toast('Backup handed over. Check that it is in Files.');
}
async function importBackup(file) {
  let backup;
  try { backup = readBackup(await file.text()); } catch (error) { return toast(error.message); }
  const count = b => `${b.tasks.length} tasks, ${b.notes.length} notes and ${b.board.length} board items`;
  const now = { tasks: [...data.tasks], notes: [...data.notes], board: [...data.board] };
  const made = Date.parse(backup.exported);
  if (!confirm(`Restore this backup${made ? ` from ${format(made, { dateStyle: 'medium' })}` : ''}?\n\nIt has ${count(backup)}.\n\nIt REPLACES what is in the app now: ${count(now)}.${backup.skipped ? `\n\n${backup.skipped} damaged items will be left out.` : ''}`)) return;
  try { await replaceAll(backup); } catch (error) { console.error(error); return toast('Import failed. Nothing was changed.'); }
  for (const s of ['tasks', 'notes', 'board']) { data[s].clear(); backup[s].forEach(i => data[s].set(i.id, i)); }
  if (made) setMeta('backup', Math.min(made, Date.now()));
  board.reset();
  render();
  toast('Backup restored');
}

// ---- Pages ----
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const onPhone = /iPhone|iPad/.test(navigator.userAgent);
const installCard = () => onPhone && !installed && h('div', { class: 'banner warn' }, h('strong', {}, 'Install before you add anything'),
  h('p', {}, 'Tap Share, then "Add to Home Screen", keep "Open as Web App" on, and tap Add. The installed app has its own storage, so items typed here in Safari will not appear there.'));

const pages = {
  today() {
    const hour = new Date().getHours(), g = groupTasks(data.tasks.values()), today = ymd(new Date());
    const notes = [...data.notes.values()].filter(n => ymd(new Date(n.created)) === today).sort(newest);
    return [h('h1', {}, `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}`),
      h('p', { class: 'meta' }, format(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })), installCard(),
      backupDue() && h('div', { class: 'banner' }, h('p', {}, 'Time for your weekly backup. If the app is deleted, everything in it goes too.'),
        h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: exportBackup }, 'Export backup'))),
      section('Overdue', g.overdue.map(taskRow), 'late'), section('Due today', g.today.map(taskRow)),
      !g.today.length && h('p', { class: 'empty' }, 'Nothing else due today.'),
      section('Next 7 days', g.week.map(taskRow)), section("Today's notes", notes.map(noteRow))];
  },
  tasks() {
    const g = groupTasks(data.tasks.values()), done = [...data.tasks.values()].filter(t => t.done).sort((a, b) => b.done - a.done);
    return [h('h1', {}, 'Tasks'), !data.tasks.size && h('p', { class: 'empty' }, 'No tasks yet. Tap "New task" to add one.'),
      section('Overdue', g.overdue.map(taskRow), 'late'), section('Due today', g.today.map(taskRow)), section('Next 7 days', g.week.map(taskRow)),
      section('Later', g.later.map(taskRow)), section('No date', g.undated.map(taskRow)),
      done.length && h('details', $('#tasks details')?.open ? { open: '' } : {}, h('summary', {}, `Completed (${done.length})`), h('ul', { class: 'list' }, done.map(taskRow)))];
  },
  notes() {
    const notes = [...data.notes.values()].sort(newest);
    return [h('h1', {}, 'Notes'), notes.length ? h('ul', { class: 'list' }, notes.map(noteRow)) : h('p', { class: 'empty' }, 'No notes yet. Tap "New note" to write one.')];
  },
  more() {
    const last = meta('backup'), storage = h('p', { class: 'meta' });
    const picker = h('input', { type: 'file', accept: '.json,.txt', hidden: '', onchange: e => e.target.files[0] && importBackup(e.target.files[0]) });
    Promise.all([navigator.storage?.persisted?.(), navigator.storage?.estimate?.()]).then(([kept, size]) => {
      storage.textContent = `${kept ? 'Protected from automatic clean-up.' : 'Not yet protected from automatic clean-up, so keep backups.'} About ${((size?.usage || 0) / 1048576).toFixed(1)} megabytes used.`;
    }).catch(() => {});
    return [h('h1', {}, 'More'), installCard(),
      h('div', { class: 'card' }, h('h2', {}, 'Backup'), h('p', {}, last ? `Last backup: ${format(last, { dateStyle: 'medium', timeStyle: 'short' })}` : 'No backup yet.'),
        h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: exportBackup }, 'Export backup'), h('button', { onclick: () => picker.click() }, 'Import backup')), picker,
        h('p', { class: 'hint' }, 'In the share sheet, choose "Save to Files". Backups are plain, unlocked files with everything in them, so keep them private.')),
      h('div', { class: 'card' }, h('h2', {}, 'Storage on this device'), storage,
        h('p', { class: 'hint' }, 'Deleting the app or clearing its website data erases everything. Only a backup can bring it back.')),
      h('div', { class: 'card' }, h('h2', {}, 'About'), h('p', {}, VERSION),
        h('p', { class: 'hint' }, 'No account, no server, no tracking. Voice notes come in Phase 2 and reminders in Phase 3.'))];
  },
};
function render() {
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== view;
  for (const b of document.querySelectorAll('nav button')) b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  $('#add').hidden = !['today', 'tasks', 'notes'].includes(view);
  $('#add span').textContent = view === 'notes' ? 'New note' : 'New task';
  if (view === 'board') board.render();
  else $(`#${view}`).replaceChildren(...pages[view]().flat().filter(Boolean));
}

// ---- Start ----
// The iPhone keyboard covers the page instead of resizing it, so sheets follow the visible part.
const fitSheets = () => {
  document.documentElement.style.setProperty('--visible', `${visualViewport.height}px`);
  document.documentElement.style.setProperty('--shift', `${visualViewport.offsetTop}px`);
};
visualViewport.addEventListener('resize', fitSheets);
visualViewport.addEventListener('scroll', fitSheets);
fitSheets();

// Keeps "overdue" and "today" right as time passes or the app is reopened.
const refresh = () => { if (!document.hidden && ['today', 'tasks'].includes(view)) render(); };

navigator.serviceWorker?.register('sw.js', { updateViaCache: 'none' }).catch(error => console.error('Offline mode is not ready', error));
try {
  const stored = await loadAll();
  for (const s of Object.keys(data)) stored[s].forEach(i => data[s].set(i.id, i));
  board = initBoard({ items: data.board, save: (...i) => save('board', ...i), remove: ids => remove('board', ...ids), toast, editText,
    savedView: meta('view'), saveView: v => setMeta('view', v) });
  if (!meta('started')) setMeta('started', Date.now());
  $('nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { view = b.dataset.view; render(); } });
  $('#add').addEventListener('click', () => (view === 'notes' ? openNote() : openTask()));
  render();
  setInterval(refresh, 60000);
  document.addEventListener('visibilitychange', refresh);
  navigator.storage?.persist?.().catch(() => {});
} catch (error) {
  console.error(error);
  $('main').replaceChildren(h('div', { class: 'page' }, h('h1', {}, 'The app did not open'), h('p', { class: 'empty' }, 'Close it fully and open it again. Nothing has been deleted. In a Private Browsing tab, storage may be unavailable.')));
}
