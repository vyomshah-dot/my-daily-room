import { showPop } from './compat.js'; // first, so the rest can rely on it
import { addDays, alertKey, groupTasks, hm, inQuiet, makeBackup, newAlerts, nextDue, readBackup, toDate, trimAlerts, TYPES, WIDGET_LINK, widgetData, ymd } from './logic.js';
import { calendarFile, calendarKey, snoozeFile, upcoming } from './calendar.js';
import { play, unlock } from './chime.js';
import { del, loadAll, put, replaceAll } from './db.js';
import { findTasks } from './parse.js';
import { initBoard } from './board.js';
import { initPhoto } from './photo.js';
import { initWork } from './work.js';
import { fetchCopy, saveCopy } from './github.js';

const VERSION = 'Draft 16 (contacts, show budgets, show templates, deliverables on the widgets)';
// Every file the app needs. sw.js keeps the same list on the phone, so the app opens and works with no internet.
const APP_FILES = ['./', 'style.css', 'app.js', 'board.js', 'calendar.js', 'chime.js', 'compat.js', 'db.js', 'github.js', 'logic.js', 'parse.js', 'photo.js', 'widget.js', 'work.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const WEEK = 7 * 864e5;
const $ = s => document.querySelector(s);
const data = { tasks: new Map(), notes: new Map(), board: new Map(), meta: new Map(), photos: new Map(), work: new Map() };
let view = 'today', board, photo, work;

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
const save = (store, ...items) => {
  if (store === 'tasks') checkAlerts(); // anything already due still alerts
  items.forEach(i => data[store].set(i.id, i));
  if (store !== 'meta') setMeta('changed', Date.now()); // tells the GitHub copy it is behind
  if (store === 'tasks') checkAlerts(true); // a reminder set for a moment that has passed stays quiet
  return put(store, ...items).catch(failed);
};
const remove = (store, ...ids) => { ids.forEach(id => data[store].delete(id)); setMeta('changed', Date.now()); return del(store, ...ids).catch(failed); };
const setMeta = (id, value) => save('meta', { id, value });
// The Work room is kept out of the GitHub copy, so its changes do not mark that copy as behind.
const saveWork = (...items) => { items.forEach(i => data.work.set(i.id, i)); return put('work', ...items).catch(failed); };
const removeWork = (...ids) => { ids.forEach(id => data.work.delete(id)); return del('work', ...ids).catch(failed); };
const meta = id => data.meta.get(id)?.value;

let toastTimer;
function toast(message, undo, ms = 6000, label = 'Undo') {
  const el = $('#toast'), button = $('#toast button');
  $('#toast span').textContent = message;
  button.textContent = label;
  button.hidden = !undo;
  button.onclick = () => { el.hidden = true; undo(); };
  showPop(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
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
const dueText = t => `Due ${dayText(t.date)}${t.time ? `, ${timeText(t.time)}` : ''}`;
const capital = s => s[0].toUpperCase() + s.slice(1);

// ---- Tasks ----
function toggle(task) {
  const undo = () => { save('tasks', task); render(); };
  if (task.done) save('tasks', { ...task, done: null });
  else if (task.repeat !== 'none') {
    const date = nextDue(task);
    save('tasks', { ...task, date, lastDone: Date.now(), snooze: 0, ...(task.checklist && { checklist: task.checklist.map(c => ({ ...c, done: false })) }) }); // a fresh round starts unticked
    toast(`Done. Next: ${dayText(date)}`, undo);
  } else {
    save('tasks', { ...task, done: Date.now() });
    toast('Done', undo);
  }
  render();
}
function taskRow(t) {
  const facts = [t.date && dayText(t.date) + (t.time ? `, ${timeText(t.time)}` : ''), t.type !== 'task' && capital(t.type),
    t.repeat !== 'none' && `Repeats ${t.repeat}`, t.priority !== 'normal' && `${capital(t.priority)} priority`,
    t.checklist?.length && `${t.checklist.filter(c => c.done).length}/${t.checklist.length} steps`].filter(Boolean).join(' · ');
  return h('li', { class: `${t.priority} ${t.done ? 'done' : ''}` },
    h('button', { class: 'tick', 'aria-label': `${t.done ? 'Mark not done' : 'Mark done'}: ${t.title}`, onclick: () => toggle(t) }),
    h('button', { class: 'open', onclick: () => openTask(t) }, h('span', {}, t.title), facts && h('span', { class: 'meta' }, facts)));
}
const section = (title, rows, cls = '') => rows.length ? [h('h2', { class: cls }, title, h('span', {}, String(rows.length))), h('ul', { class: 'list' }, rows)] : [];

// Every overdue task moves to today in one tap. A time that has already gone today is dropped. Undo puts them back.
function moveOverdue() {
  const today = ymd(new Date()), now = hm(new Date()), late = groupTasks(data.tasks.values()).overdue;
  if (!late.length) return;
  const moved = late.map(t => ({ ...t, date: today, time: t.time && t.time > now ? t.time : '', snooze: 0,
    anchorDay: t.repeat === 'monthly' ? t.anchorDay : toDate(today).getDate() }));
  save('tasks', ...moved);
  render();
  toast(`${moved.length === 1 ? '1 task' : `${moved.length} tasks`} moved to today`, () => { save('tasks', ...late); render(); });
}
const overdueBar = g => g.overdue.length > 0 && h('div', { class: 'bar move' }, h('button', { onclick: moveOverdue }, 'Move all overdue to today'));

const newTask = () => ({ id: crypto.randomUUID(), title: '', notes: '', date: '', time: '', type: 'task', repeat: 'none', priority: 'normal', remind: '', anchorDay: null, created: Date.now(), done: null });
// One line, like "Call Ravi tomorrow at 5", saved at once. Undo takes it back.
function quickAdd(text) {
  const added = findTasks(text).filter(t => t.title).map(({ title, date, time, repeat, type }) =>
    ({ ...newTask(), title, date, time, repeat, type, remind: time ? '0' : '', anchorDay: date ? toDate(date).getDate() : null }));
  if (!added.length) return toast('Please type what needs doing.');
  save('tasks', ...added);
  render();
  const [t] = added;
  toast(added.length > 1 ? `${added.length} tasks added` : `Added: ${t.title}${t.date ? `, ${dayText(t.date)}` : ''}${t.time ? ` at ${timeText(t.time)}, with a reminder` : ''}`,
    () => { remove('tasks', ...added.map(a => a.id)); render(); });
}
const quickBar = () => {
  const box = h('input', { 'aria-label': 'New task. Leave empty and tap Add for the full form.', placeholder: 'New task, like: call Ravi at 5', maxlength: '300', autocomplete: 'off', enterkeyhint: 'done' });
  return h('form', { class: 'quick', onsubmit: e => { e.preventDefault(); if (box.value.trim()) quickAdd(box.value); else openTask(); } }, box, h('button', { class: 'primary' }, 'Add'));
};

const taskSheet = $('#task-sheet'), form = $('#task-sheet form'), fields = form.elements;
let draft, isNew, confirming, suggestions = [], suggested = 0;
// With a suggestion (from a note), nothing is saved until "Save task" is tapped.
function openTask(task, suggestion) {
  isNew = !task;
  confirming = !!suggestion;
  draft = task ? { ...task } : newTask();
  if (confirming) {
    const { heard, ...found } = suggestion;
    Object.assign(draft, found, { anchorDay: found.date ? toDate(found.date).getDate() : null, remind: found.time ? '0' : '' });
    $('#task-found').textContent = heard.length ? `Found ${heard.map(w => `“${w}”`).join(', ')}: ${dayText(found.date)}${found.time ? `, ${timeText(found.time)}` : ''}. Please check it.` : 'No date found in this note. Add one if you need it.';
  }
  $('#task-found').hidden = $('#task-skip').hidden = !confirming;
  $('#task-sheet .primary').textContent = confirming ? 'Save task' : 'Done';
  $('#task-sheet .primary').disabled = confirming && !draft.title;
  $('#save-hint').textContent = confirming ? 'Nothing is saved until you tap Save task.' : 'Changes save as you type.';
  $('#task-heading').textContent = confirming ? (suggested > 1 ? `Task ${suggested - suggestions.length} of ${suggested}` : 'Save this task?') : isNew ? 'New task' : 'Edit task';
  $('#task-delete').hidden = isNew;
  $('#task-calendar').hidden = confirming || closedRoute() !== 'calendar';
  $('#task-more').open = draft.type !== 'task' || draft.priority !== 'normal';
  buildPresets();
  fillTask();
  taskSheet.returnValue = '';
  taskSheet.showModal();
  taskSheet.scrollTop = 0;
  if (isNew && !confirming) fields.title.focus(); else $('#task-sheet .primary').focus();
}
function fillTask() {
  for (const f of ['title', 'date', 'time', 'remind', 'repeat', 'priority', 'notes']) if (fields[f].value !== draft[f]) fields[f].value = draft[f];
  for (const b of form.querySelectorAll('[data-set]')) b.setAttribute('aria-pressed', draft[b.dataset.set] === b.value);
  drawChecklist();
  const added = draft.date && (meta('calendar') || {})[draft.id];
  $('#task-calendar').disabled = !draft.date || !draft.title.trim();
  $('#task-calendar').textContent = !added ? 'Add to iPhone Calendar' : added === calendarKey(draft) ? 'Add to iPhone Calendar again' : 'Calendar has the old version: add again';
}
function changeTask(changes) {
  // The same rule everywhere: giving a time, or choosing the type Reminder, sets a reminder. You can still turn it off.
  if (!draft.remind && ((changes.time && !draft.time) || changes.type === 'reminder')) changes = { ...changes, remind: '0' };
  if ('date' in changes || 'time' in changes || 'remind' in changes) changes = { ...changes, snooze: 0 }; // a snooze belongs to the old time
  Object.assign(draft, changes);
  if (changes.date === '') Object.assign(draft, { time: '', repeat: 'none', remind: '' }); // these need a date
  else if (!draft.date && (draft.time || draft.repeat !== 'none' || draft.remind)) draft.date = ymd(new Date());
  if ('date' in changes || !draft.anchorDay) draft.anchorDay = draft.date ? toDate(draft.date).getDate() : null;
  fillTask();
  if (confirming) { $('#task-sheet .primary').disabled = !draft.title.trim(); return; }
  const title = draft.title.trim() || (isNew ? '' : data.tasks.get(draft.id).title); // an existing task keeps its last title
  if (title) save('tasks', { ...draft, title });
  else if (data.tasks.has(draft.id)) remove('tasks', draft.id); // a new task whose title was cleared again
}
form.addEventListener('input', e => { if (e.target.name) changeTask({ [e.target.name]: e.target.value }); });
form.addEventListener('click', e => { const b = e.target.closest('[data-set]'); if (b) changeTask({ [b.dataset.set]: b.value }); });
// ---- Checklist inside a task: steps you tick off one by one ----
const checkNew = $('#check-new');
function drawChecklist() {
  const list = draft.checklist || [], set = checklist => changeTask({ checklist });
  $('#check-count').textContent = list.length ? `${list.filter(c => c.done).length} of ${list.length} done` : '';
  $('#check-list').replaceChildren(...list.map(c => h('li', { class: c.done ? 'done' : '' },
    h('label', {}, h('input', { type: 'checkbox', ...(c.done && { checked: '' }), onchange: e => set(list.map(x => (x.id === c.id ? { ...x, done: e.target.checked } : x))) }), h('span', {}, c.text)),
    h('button', { type: 'button', class: 'quiet', 'aria-label': `Remove step: ${c.text}`, onclick: () => set(list.filter(x => x.id !== c.id)) }, '×'))));
}
function addStep() {
  const text = checkNew.value.trim();
  if (!text) return;
  changeTask({ checklist: [...(draft.checklist || []), { id: crypto.randomUUID(), text: text.slice(0, 300), done: false }] });
  checkNew.value = '';
  checkNew.focus();
}
$('#check-add').addEventListener('click', addStep);
checkNew.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addStep(); } }); // Enter adds a step instead of closing the form

function nextSuggestion() { if (suggestions.length) openTask(null, suggestions.shift()); }
$('#task-skip').addEventListener('click', () => taskSheet.close('skip'));
$('#task-calendar').addEventListener('click', async () => { await addToCalendar([data.tasks.get(draft.id)]); fillTask(); });
taskSheet.addEventListener('close', () => {
  if (confirming) {
    if (taskSheet.returnValue === 'save') { save('tasks', { ...draft, title: draft.title.trim() }); toast('Task saved'); }
    render();
    return nextSuggestion();
  }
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
let onText, onTextClose, onTextDelete, openedNote;
function editText(heading, value, change, { close, remove: removeText, hint = '', note = false, onBoard = true } = {}) {
  [onText, onTextClose, onTextDelete] = [change, close, removeText];
  $('#text-heading').textContent = heading;
  $('#text-delete').hidden = !removeText;
  $('#text-hint').textContent = hint;
  $('#note-tools').hidden = !note;
  $('#to-board').hidden = onBoard;
  $('#to-task').disabled = !value.trim();
  area.value = value;
  textSheet.showModal();
  area.focus();
}
area.addEventListener('input', () => { onText(area.value); $('#to-task').disabled = !area.value.trim(); });
textSheet.addEventListener('close', () => onTextClose?.());
$('#text-delete').addEventListener('click', () => onTextDelete());

function openNote(note = { id: crypto.randomUUID(), text: '', created: Date.now() }) {
  const saved = data.notes.has(note.id);
  openedNote = note.id;
  editText(saved ? 'Edit note' : 'New note', note.text,
    text => text.trim() ? save('notes', { ...note, text }) : data.notes.has(note.id) && remove('notes', note.id),
    {
      note: true, onBoard: !saved || board.hasCard(note.id),
      hint: saved ? '' : 'Tap the microphone on the iPhone keyboard and speak, or just type.',
      close() {
        const now = data.notes.get(note.id);
        if (now && saved) board.growCard(now);
        else if (now) { board.addCard(now); toast('Note saved. It is on your board too.'); }
        else if (saved) {
          const gone = board.removeCard(note.id);
          toast('Note deleted', () => { save('notes', note); save('board', ...gone); render(); });
        }
        render();
      },
      remove: saved && (() => { remove('notes', note.id); textSheet.close(); }),
    });
}
$('#to-task').addEventListener('click', () => {
  suggestions = findTasks(area.value);
  suggested = suggestions.length;
  textSheet.addEventListener('close', nextSuggestion, { once: true }); // after the note itself is saved
  textSheet.close();
});
$('#to-board').addEventListener('click', () => {
  textSheet.addEventListener('close', () => { const note = data.notes.get(openedNote); if (note) { board.addCard(note); render(); toast('Added to your board'); } }, { once: true });
  textSheet.close();
});
const newest = (a, b) => b.created - a.created;
const noteRow = n => h('li', { class: 'note' }, h('button', { class: 'open', onclick: () => openNote(n) },
  h('span', { class: 'text' }, n.text), h('span', { class: 'meta' }, format(n.created, { dateStyle: 'medium', timeStyle: 'short' }))));

// ---- Backup ----
const hasData = () => data.tasks.size + data.notes.size + data.board.size + data.work.size > 0;
const backupDue = () => hasData() && Date.now() - Math.max(meta('backup') || 0, meta('started') || 0) > WEEK;
// Hands a file to the iPhone's share sheet, or downloads it on a computer. Several versions of one file can be offered.
async function handOver(files, what) {
  const file = matchMedia('(pointer: coarse)').matches && files.find(f => navigator.canShare?.({ files: [f] }));
  try {
    if (file) await navigator.share({ files: [file] });
    else {
      const a = h('a', { href: URL.createObjectURL(files[0]), download: files[0].name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    return true;
  } catch (error) {
    toast(error.name === 'AbortError' ? `${what} cancelled` : `${what} failed. Please try again.`);
    return false;
  }
}
const everything = () => ({ tasks: [...data.tasks.values()], notes: [...data.notes.values()], board: [...data.board.values()] });
async function exportBackup() {
  const json = makeBackup({ ...everything(), work: [...data.work.values()] }); // the file keeps your Work room too; the GitHub copy does not
  const name = `my-daily-room-${ymd(new Date())}`;
  // Some Safari versions may refuse to share .json, so the same content is offered as .txt. Import reads both.
  const files = [new File([json], `${name}.json`, { type: 'application/json' }), new File([json], `${name}.txt`, { type: 'text/plain' })];
  if (!await handOver(files, 'Backup')) return;
  await setMeta('backup', Date.now());
  render();
  toast('Backup handed over. Check that it is in Files.');
}
async function importBackup(json) { // true when it was restored
  let backup;
  try { backup = readBackup(json); } catch (error) { toast(error.message); return false; }
  const count = b => `${b.tasks.length} tasks, ${b.notes.length} notes, ${b.board.length} board items${b.work ? ` and ${b.work.length} Work room items` : ''}`;
  const now = { tasks: [...data.tasks], notes: [...data.notes], board: [...data.board], ...(backup.work && { work: [...data.work] }) };
  const made = Date.parse(backup.exported);
  if (!confirm(`Restore this backup${made ? ` from ${format(made, { dateStyle: 'medium' })}` : ''}?\n\nIt has ${count(backup)}.\n\nIt REPLACES what is in the app now: ${count(now)}.${backup.skipped ? `\n\n${backup.skipped} damaged items will be left out.` : ''}`)) return false;
  try { await replaceAll(backup); } catch (error) { console.error(error); toast('Import failed. Nothing was changed.'); return false; }
  for (const s of ['tasks', 'notes', 'board', ...(backup.work ? ['work'] : [])]) { data[s].clear(); backup[s].forEach(i => data[s].set(i.id, i)); }
  if (made) setMeta('backup', Math.min(made, Date.now()));
  setMeta('changed', Date.now());
  checkAlerts(true);
  board.reset();
  render();
  toast('Backup restored');
  return true;
}

// ---- GitHub storage: an extra copy in your own private repository ----
let saving = false, lastTry = 0;
const keepGithub = (account, changes) => meta('github')?.repo === account.repo && setMeta('github', { ...meta('github'), ...changes }); // not after Disconnect
// ---- Offline mode: the app never goes online by itself. Everything works; only the GitHub copy waits. ----
const offlineMode = () => meta('offline') === true;
const online = () => navigator.onLine !== false;
const pausedText = 'Offline mode is on, so nothing goes online. Turn it off in More to use GitHub.';
async function saveToGithub(byHand) {
  const account = meta('github'), started = Date.now();
  if (offlineMode()) { if (byHand) toast(pausedText); return; }
  if (!account || saving) return;
  saving = true;
  lastTry = started;
  if (byHand) toast('Saving to GitHub…', null, 60000);
  try {
    const { sha, megabytes } = await saveCopy(account, everything(), sha => keepGithub(account, { seen: [...account.seen, sha] }));
    await keepGithub(account, { seen: [sha], megabytes, saved: started, problem: '', other: '' });
    await setMeta('backup', started);
    if (byHand) toast('Saved to GitHub');
  } catch (error) {
    if (!error.offline) { console.warn(error); await keepGithub(account, { problem: error.message, other: error.other || '' }); }
    if (byHand) toast(error.message);
  } finally { saving = false; }
  if (byHand) render();
}
const githubBehind = () => meta('github') && (meta('changed') || 1) > (meta('github').saved || 0);
// A copy from somewhere else is never overwritten without asking, so then it waits for you.
const saveSoon = gap => { if (!offlineMode() && online() && githubBehind() && !meta('github').other && Date.now() - lastTry > gap) saveToGithub(); };
async function connectGithub(repo, token) {
  repo = repo.trim().replace(/^https:\/\/github\.com\//, '').replace(/(\.git|\/)$/, '');
  if (offlineMode()) return toast(pausedText);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token.trim()) return toast('Fill in the repository, like name/my-daily-room-data, and the key.');
  await setMeta('github', { repo, token: token.trim(), seen: [] });
  await saveToGithub(true);
  if (!meta('github').saved && !meta('github').other) { remove('meta', 'github'); render(); } // a wrong key is not kept
}
async function restoreFromGithub() {
  const account = meta('github');
  if (offlineMode()) return toast(pausedText);
  toast('Fetching your copy…', null, 60000);
  try {
    const { json, sha } = await fetchCopy(account);
    $('#toast').hidden = true;
    if (await importBackup(json)) { await keepGithub(account, { seen: [sha], saved: Date.now(), problem: '', other: '' }); render(); }
  } catch (error) { console.warn(error); toast(error.message); }
}
function replaceGithub() {
  if (!confirm('Save this phone\'s data over the copy on GitHub?\n\nThe older copy stays in the repository\'s history.')) return;
  setMeta('github', { ...meta('github'), seen: [meta('github').other] });
  saveToGithub(true);
}
function githubCard() {
  const g = meta('github'), title = h('h2', {}, 'GitHub storage');
  if (offlineMode()) return h('div', { class: 'card', id: 'github' }, title, h('p', {}, g ? `Paused while offline mode is on.${githubBehind() ? ' Changes will be saved when you turn it off.' : ' Everything was saved.'}` : 'Not connected. Turn offline mode off to connect it.'),
    g && h('p', { class: 'meta' }, g.repo));
  if (!g) {
    const owner = /\.github\.io$/.test(location.hostname) ? location.hostname.split('.')[0] : 'your-name';
    const repo = h('input', { value: `${owner}/my-daily-room-data`, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
    const token = h('input', { type: 'password', autocomplete: 'off' });
    return h('div', { class: 'card', id: 'github' }, title, h('p', {}, 'Keeps a copy of your tasks, notes and board in your own private GitHub repository, with older versions.'),
      h('label', {}, 'Repository', repo), h('label', {}, 'Key (GitHub calls it a fine-grained token)', token),
      h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => connectGithub(repo.value, token.value) }, 'Connect')),
      h('p', { class: 'hint' }, 'The guide shows how to make the key. It stays on this phone and is never in a backup. GitHub can read what is stored there, so leave out passwords.'));
  }
  return h('div', { class: `card ${g.problem ? 'warn' : ''}`, id: 'github' }, title,
    h('p', {}, g.problem || (githubBehind() ? 'Changes are waiting to be saved.' : 'Everything is saved.')),
    h('p', { class: 'meta' }, `${g.repo}${g.saved ? ` · last saved ${format(g.saved, { dateStyle: 'medium', timeStyle: 'short' })}` : ''}${g.megabytes === undefined ? '' : ` · ${Math.ceil(g.megabytes)} of about 10,000 megabytes`}`),
    g.megabytes > 9000 && h('p', {}, 'This repository is nearly full. Make a new private one, tap Disconnect, then connect the new one. The old one keeps its history.'),
    h('div', { class: 'bar' }, g.other ? h('button', { onclick: replaceGithub }, 'Replace GitHub copy') : h('button', { class: 'primary', onclick: () => saveToGithub(true) }, 'Save now'),
      h('button', { class: g.other ? 'primary' : '', onclick: restoreFromGithub }, 'Restore'),
      h('button', { onclick: () => { remove('meta', 'github'); render(); toast('Disconnected. The copy stays on GitHub.'); } }, 'Disconnect')),
    h('p', { class: 'hint' }, 'Saves by itself while the app is open and you are online. The app keeps working without it.'));
}

// ---- Alerts: a list, a pop-up card and a sound while the app is open ----
const alerts = () => meta('alerts') || [];
const settings = () => ({ sound: true, quiet: false, from: '22:00', to: '07:00', ...meta('settings') });
const setSetting = changes => setMeta('settings', { ...settings(), ...changes });
// The task an alert is about, unless it has since been done, moved or deleted.
const alertTask = a => { const t = data.tasks.get(a.task); return t && !t.done && alertKey(t) === a.key ? t : null; };
const unread = () => alerts().filter(a => !a.read && alertTask(a));
const markRead = (...keys) => setMeta('alerts', alerts().map(a => (keys.includes(a.key) ? { ...a, read: true } : a)));
let onCard = [];

function checkAlerts(silently) {
  if (document.hidden && !silently) return; // it waits until you are back
  const fresh = newAlerts(data.tasks.values(), alerts()), again = silently ? [] : alerts().filter(a => a.until && a.until <= Date.now());
  if (!fresh.length && !again.length) return;
  const list = alerts().map(a => (again.includes(a) ? { ...a, until: 0 } : a));
  setMeta('alerts', trimAlerts([...fresh.map(a => (silently ? { ...a, read: true, hidden: true } : a)), ...list], data.tasks));
  if (silently) return;
  fresh.push(...again.filter(alertTask));
  if (!fresh.length) return; // a snoozed task was done, moved or deleted meanwhile
  if (!inQuiet(new Date(), settings())) {
    onCard.unshift(...fresh);
    if (settings().sound) play().catch(console.error);
    showCard();
  }
  if (['today', 'alerts'].includes(view) && !typing()) render(); else showCounts();
}
function showCard() {
  const card = $('#alert');
  onCard = onCard.filter(a => alertTask(a) && alerts().some(b => b.key === a.key && !b.read));
  card.hidden = true;
  if (!onCard.length || $('dialog[open]')) return; // an open form comes first; the card follows when it closes
  const one = onCard.length === 1 && alertTask(onCard[0]);
  const close = after => () => { if (one) markRead(onCard[0].key); onCard = []; card.hidden = true; after?.(); render(); };
  // A snooze is kept on the task too, so Calendar or Scriptable can bring it back while the app is closed.
  const snooze = minutes => () => {
    const keys = onCard.map(a => a.key), until = Date.now() + minutes * 6e4, tasks = onCard.map(alertTask).filter(Boolean);
    setMeta('alerts', alerts().map(a => (keys.includes(a.key) ? { ...a, until } : a)));
    if (tasks.length) save('tasks', ...tasks.map(t => ({ ...data.tasks.get(t.id), snooze: until })));
    onCard = [];
    card.hidden = true;
    render();
    const when = minutes === 60 ? '1 hour' : `${minutes} minutes`, route = closedRoute();
    if (route === 'calendar') toast(`Back in ${when}. Add it to Calendar so it rings with the app closed.`, () => handOver([new File([snoozeFile(tasks, until)], 'snooze.ics', { type: 'text/calendar' })], 'Calendar'), 15000, 'Add to Calendar');
    else if (route === 'scriptable' && meta('widgets')) toast(`Back in ${when}. Send it to Scriptable so it rings with the app closed.`, updateWidgets, 15000, 'Send');
    else toast(`It will come back in ${when}, while the app is open`);
  };
  card.replaceChildren(h('strong', {}, one ? one.title : `${onCard.length} reminders`),
    h('p', { class: 'meta' }, one ? dueText(one) : onCard.slice(0, 3).map(a => a.title).join(', ') + (onCard.length > 3 ? ' and more' : '')),
    h('div', { class: 'bar' }, ...(one ? [h('button', { class: 'primary', onclick: close(() => toggle(one)) }, 'Done'), h('button', { onclick: close(() => openTask(one)) }, 'Open')]
      : [h('button', { class: 'primary', onclick: close(() => { view = 'alerts'; }) }, 'See all')]), h('button', { onclick: snooze(10) }, '10 min'), h('button', { onclick: snooze(60) }, '1 hour'), h('button', { onclick: close() }, 'Close')));
  showPop(card);
}
document.querySelectorAll('dialog').forEach(d => d.addEventListener('close', () => setTimeout(showCard)));
const alertRow = a => {
  const t = alertTask(a), open = () => { markRead(a.key); render(); if (data.tasks.has(a.task)) openTask(data.tasks.get(a.task)); };
  return h('li', { class: `alert ${t && !a.read ? 'unread' : ''}` }, h('button', { class: 'open', onclick: open },
    h('span', {}, t?.title || a.title), h('span', { class: 'meta' }, `${format(a.at, { dateStyle: 'medium', timeStyle: 'short' })} · ${t ? dueText(t) : 'done, changed or deleted'}`)));
};
const onOff = (label, name) => h('button', { 'aria-pressed': String(settings()[name]), onclick: () => { setSetting({ [name]: !settings()[name] }); render(); } }, `${label}: ${settings()[name] ? 'on' : 'off'}`);
const timeField = (label, name) => h('label', {}, label, h('input', { type: 'time', value: settings()[name], onchange: e => e.target.value && setSetting({ [name]: e.target.value }) }));
// How to be reminded while the app is closed. Only the chosen way is used, so nothing reminds you twice.
const closedRoute = () => settings().closed ?? (meta('widgets') ? 'scriptable' : Object.keys(meta('calendar') || {}).length ? 'calendar' : '');
const routeButton = (value, label) => h('button', { 'aria-pressed': String(closedRoute() === value), onclick: () => { setSetting({ closed: value }); render(); } }, label);
// ---- The offline card: the switch, where things stand, and whether every file is kept on this phone ----
async function offlineReady() {
  if (!window.caches) return null;
  const missing = [];
  for (const f of APP_FILES) if (!(await caches.match(new URL(f, location.href).href, { ignoreSearch: true }))) missing.push(f);
  return missing;
}
function setOffline(on) {
  setMeta('offline', on);
  render();
  toast(on ? 'Offline mode on. The app works the same, and nothing goes online.' : online() ? 'Offline mode off. GitHub saving starts again.' : 'Offline mode off. This phone has no internet right now, so GitHub waits.');
  if (!on) saveSoon(0);
}
function offlineCard() {
  const ready = h('p', { class: 'meta' }, 'Checking the files kept on this phone…');
  offlineReady().then(missing => {
    ready.textContent = missing === null ? 'This browser cannot keep app files, so it needs the internet to open.'
      : !missing.length ? `Ready with no internet: all ${APP_FILES.length} app files are kept on this phone.`
        : `${missing.length} of ${APP_FILES.length} app files are not kept yet. Open the app once with internet to finish.`;
  }).catch(() => { ready.textContent = 'Could not check the files kept on this phone.'; });
  const status = offlineMode() ? 'Offline mode is on.' : online() ? 'Online.' : 'No internet right now.';
  return h('div', { class: 'card', id: 'offline' }, h('h2', {}, 'Offline and online'),
    h('p', {}, `${status} Everything in the app works without internet: tasks, reminders, notes, board, photos, the Work room, backups, Calendar and widgets.`), ready,
    h('div', { class: 'bar' }, h('button', { class: offlineMode() ? '' : 'primary', 'aria-pressed': String(offlineMode()), onclick: () => setOffline(!offlineMode()) }, offlineMode() ? 'Turn offline mode off' : 'Turn offline mode on'),
      !offlineMode() && online() && offlineCopy && h('button', { onclick: checkUpdate }, 'Check for app update')),
    h('p', { class: 'hint' }, 'Offline mode stops the GitHub copy, so none of your data leaves the phone. When the phone has internet, it may still quietly look for a newer version of the app; that sends nothing of yours. A new version needs internet once to arrive.'));
}
async function checkUpdate() {
  toast('Checking…', null, 20000);
  try { await offlineCopy.update(); toast(offlineCopy.installing || offlineCopy.waiting ? 'A new version is coming. It shows next time you are on Today.' : 'You have the newest version.'); }
  catch { toast('Could not check. Try again when you have internet.'); }
}
const netPill = () => (offlineMode() || !online()) && h('button', { class: 'pill-net', onclick: () => { view = 'more'; render(); $('#offline')?.scrollIntoView(); } }, offlineMode() ? 'Offline mode' : 'No internet');

const alertCard = () => h('div', { class: 'card', id: 'reminders' }, h('h2', {}, 'Reminders'),
  h('p', {}, 'While this app is closed, remind me with:'),
  h('div', { class: 'chips' }, routeButton('calendar', 'iPhone Calendar'), routeButton('scriptable', 'Scriptable'), routeButton('none', 'Nothing')),
  closedRoute() === 'calendar' ? calendarPart() : h('p', { class: 'hint' }, { scriptable: 'Reminders go along each time you tap Update widgets. Set it up under Widgets below.', none: 'Reminders show only while this app is open.' }[closedRoute()] || 'Calendar is the simplest: nothing to install. Scriptable is a free app that also makes widgets, and handles changed tasks better.'),
  h('p', {}, 'While it is open, they pop up here:'),
  h('div', { class: 'chips' }, onOff('Sound', 'sound'), onOff('Quiet hours', 'quiet'), h('button', { onclick: () => play().catch(() => toast('The sound could not play.')) }, 'Play sound')),
  settings().quiet && h('div', { class: 'pair' }, timeField('From', 'from'), timeField('Until', 'to')),
  h('p', { class: 'hint' }, `${settings().quiet ? 'In quiet hours, reminders go to the list with no card or sound. ' : ''}The sound follows the iPhone's silent switch.`), badgePart());

// ---- The numbers on the Today button and on the app icon ----
function showCounts() {
  const n = unread().length, g = groupTasks(data.tasks.values());
  $('#unread').hidden = !n;
  $('#unread').textContent = n;
  $('[data-view=today]').setAttribute('aria-label', n ? `Today, ${n} unread ${n === 1 ? 'alert' : 'alerts'}` : 'Today');
  navigator.setAppBadge?.(g.overdue.length + g.today.length).catch(() => {}); // zero clears it
}
// iPhone shows the number only once notifications are allowed, and only for the installed app.
async function allowBadge() {
  const answer = await Notification.requestPermission();
  toast(answer === 'granted' ? 'The app icon now shows your count' : 'Not allowed. You can change this in the iPhone Settings, under Notifications.');
  render();
}
const badgePart = () => (!navigator.setAppBadge || !window.Notification ? null // needs iOS 16.4 and the installed app
  : Notification.permission === 'granted' ? h('p', { class: 'hint' }, 'The app icon shows how many tasks are overdue or due today. It updates while the app is open.')
    : h('div', { class: 'bar' }, h('span', {}, 'Number of due tasks on the app icon'), h('button', { onclick: allowBadge }, 'Show the number')));

// ---- iPhone Calendar ----
async function addToCalendar(tasks) {
  const text = calendarFile(tasks), file = type => new File([text], 'my-daily-room.ics', { type });
  if (!await handOver([file('text/calendar'), file('text/plain')], 'Calendar')) return;
  const kept = Object.entries(meta('calendar') || {}).filter(([id]) => data.tasks.has(id));
  await setMeta('calendar', Object.fromEntries([...kept, ...tasks.map(t => [t.id, calendarKey(t)])]));
  render();
  toast('Handed over. Check that it is in Calendar.');
}
// Reminders that Calendar does not have yet, or has an old version of.
const calendarBehind = () => upcoming(data.tasks.values()).filter(t => t.remind && (meta('calendar') || {})[t.id] !== calendarKey(t));
const calendarPart = () => {
  const all = upcoming(data.tasks.values()), was = meta('calendar') || {}, fresh = all.filter(t => was[t.id] !== calendarKey(t));
  const some = fresh.length && fresh.length < all.length;
  return h('div', { class: 'part' }, !all.length && h('p', { class: 'hint' }, 'Tasks with a date can be added to Calendar here.'),
    all.length && h('div', { class: 'bar' }, some && h('button', { class: 'primary', onclick: () => addToCalendar(fresh) }, `Add ${fresh.length} new or changed`),
      h('button', { class: some ? '' : 'primary', onclick: () => addToCalendar(all) }, `Add all upcoming (${all.length})`)),
    h('details', {}, h('summary', {}, 'How it works'), h('ol', {},
      h('li', {}, 'In the share sheet, choose Calendar. If it is not there, choose Save to Files, open the Files app and tap the file.'),
      h('li', {}, 'Tap Add All, then pick a calendar. Pick a Google one to see the events in Google Calendar too.'),
      h('li', {}, 'If you changed a task you added before, delete its old event in Calendar first. The iPhone may ignore or repeat a second copy.'))),
    h('p', { class: 'hint' }, 'Calendar keeps its own copy. Ticking or deleting a task here does not remove its event.'));
};

// ---- Widgets, drawn by the free Scriptable app ----
let widgetScript = '';
fetch('widget.js').then(r => r.text()).then(t => { widgetScript = t; }).catch(console.error); // ready early: iPhone only allows copying right on the tap
const widgetPieces = () => [...data.work.values()].filter(w => w.kind === 'deliverable' && w.status !== 'delivered' && w.due).map(w => ({ title: w.title, due: w.due, who: data.work.get(w.owner)?.name || '' }));
const widgetList = () => { const list = widgetData({ tasks: data.tasks.values(), notes: data.notes.values(), settings: settings(), pieces: widgetPieces() }); return closedRoute() === 'scriptable' ? list : { ...list, alerts: [] }; };
// Only a changed task or note makes them old. A new day does not: the widgets work out "overdue" and "tomorrow" themselves.
const widgetKey = list => JSON.stringify([list.tasks.map(String).sort(), list.note, closedRoute() === 'scriptable',
  [...data.tasks.values()].filter(t => t.snooze && !t.done).map(t => t.id + t.snooze).sort()]); // a new snooze needs sending too
const widgetsOld = () => meta('widgets') && meta('widgets') !== widgetKey(widgetList());
function updateWidgets() {
  if (!closedRoute()) setSetting({ closed: 'scriptable' }); // with nothing chosen yet, using it chooses it
  const list = widgetList();
  setMeta('widgets', widgetKey(list));
  location.href = WIDGET_LINK + encodeURIComponent(JSON.stringify({ ...list, at: Date.now() }));
  render();
}
const copyScript = () => navigator.clipboard.writeText(widgetScript).then(() => toast('Copied. Now paste it into Scriptable.'), () => toast('Could not copy. Please try again.'));
const widgetCard = () => h('div', { class: 'card' }, h('h2', {}, 'Widgets'),
  h('p', {}, `The free app Scriptable shows your list, and Work pieces due this week, on the Home Screen${closedRoute() === 'scriptable' ? ' and sends your reminders' : ''}. Tap after every change.`),
  h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: updateWidgets }, 'Update widgets')),
  h('details', {}, h('summary', {}, 'Set up (once)'), h('ol', {},
    h('li', {}, 'Install the free app Scriptable from the App Store.'),
    h('li', {}, h('button', { onclick: copyScript }, 'Copy widget script')),
    h('li', {}, h('a', { href: 'scriptable:///add' }, 'Open a new script in Scriptable'), ', paste, and name it exactly Daily Room.'),
    h('li', {}, 'Come back here and tap Update widgets. Allow notifications if the iPhone asks.'),
    h('li', {}, 'Touch and hold the Home Screen, tap Edit, Add Widget, Scriptable, and pick a size.'),
    h('li', {}, 'Touch and hold the new widget, tap Edit Widget, and set Script to Daily Room. In Parameter, type one word: today, next, week, deadlines, progress or note.'))),
  h('p', { class: 'hint' }, 'Your list goes straight from this app to Scriptable on this phone. With Scriptable chosen under Reminders, it sets the next 40, up to 14 for each repeating task. Anyone who can see your screen can read a widget.'));

// ---- Pages ----
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const onPhone = /iPhone|iPad/.test(navigator.userAgent);
const installCard = () => onPhone && !installed && h('div', { class: 'banner warn' }, h('strong', {}, 'Install before you add anything'),
  h('p', {}, 'Tap Share, then "Add to Home Screen", keep "Open as Web App" on, and tap Add. The installed app has its own storage, so items typed here in Safari will not appear there.'));

const pages = {
  today() {
    const hour = new Date().getHours(), g = groupTasks(data.tasks.values()), today = ymd(new Date());
    const notes = [...data.notes.values()].filter(n => ymd(new Date(n.created)) === today).sort(newest);
    return [h('div', { class: 'top' }, h('h1', {}, `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}`),
      h('div', { class: 'bar' }, netPill(), h('button', { onclick: () => { view = 'search'; query = ''; render(); $('#search input').focus(); } }, 'Search'),
        h('button', { onclick: () => { view = 'alerts'; render(); } }, 'Alerts', unread().length && h('b', { class: 'count' }, String(unread().length))))),
      h('p', { class: 'meta' }, format(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })), installCard(), quickBar(), work.focusCard(),
      backupDue() && h('div', { class: 'banner' }, h('p', {}, 'Time for your weekly backup. If the app is deleted, everything in it goes too.'),
        h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: exportBackup }, 'Export backup'))),
      meta('github')?.problem && h('div', { class: 'banner warn' }, h('p', {}, `GitHub copy: ${meta('github').problem}`), h('div', { class: 'bar' }, h('button', { onclick: () => { view = 'more'; render(); } }, 'Open More'))),
      !closedRoute() && upcoming(data.tasks.values()).some(t => t.remind) && h('div', { class: 'banner' }, h('div', { class: 'bar' }, h('span', {}, 'Reminders come only while this app is open.'), h('button', { onclick: () => { view = 'more'; render(); $('#reminders').scrollIntoView(); } }, 'Choose how'))),
      closedRoute() === 'calendar' && calendarBehind().length > 0 && h('div', { class: 'banner' }, h('div', { class: 'bar' }, h('span', {}, `${calendarBehind().length} new or changed reminders are not in Calendar.${calendarBehind().some(t => (meta('calendar') || {})[t.id]) ? ' For a changed one, delete its old event there first.' : ''}`), h('button', { onclick: () => addToCalendar(calendarBehind()) }, 'Add to Calendar'))),
      widgetsOld() && h('div', { class: 'banner' }, h('div', { class: 'bar' }, h('span', {}, `Your widgets${closedRoute() === 'scriptable' ? ' and reminders' : ''} use an older list.`), h('button', { onclick: updateWidgets }, 'Update widgets'))),
      section('Overdue', g.overdue.map(taskRow), 'late'), overdueBar(g), section('Due today', g.today.map(taskRow)),
      !g.today.length && h('p', { class: 'empty' }, 'Nothing else due today.'), work.todayParts(),
      section('Next 7 days', g.week.map(taskRow)), section("Today's notes", notes.map(noteRow))];
  },
  search() {
    const results = h('div'), box = h('input', { type: 'search', class: 'find', value: query, 'aria-label': 'Search tasks, notes and work', placeholder: 'Search tasks, notes and work', autocomplete: 'off', enterkeyhint: 'search' });
    const show = () => {
      query = box.value;
      const words = query.toLowerCase().split(/\s+/).filter(Boolean), has = text => words.every(w => text.toLowerCase().includes(w));
      const tasks = [...data.tasks.values()].filter(t => has(`${t.title} ${t.notes} ${(t.checklist || []).map(c => c.text).join(' ')}`)).sort((a, b) => !!a.done - !!b.done || newest(a, b)), notes = [...data.notes.values()].filter(n => has(n.text)).sort(newest);
      const found = [...section('Tasks', tasks.map(taskRow)), ...section('Notes', notes.map(noteRow)), ...(words.length ? section('Work', work.find(words)) : [])];
      results.replaceChildren(...(!words.length ? [] : found.length ? found : [h('p', { class: 'empty' }, 'Nothing found.')]));
    };
    box.addEventListener('input', show);
    show();
    return [h('div', { class: 'top' }, h('h1', {}, 'Search'), h('button', { onclick: () => { view = 'today'; render(); } }, 'Back')), box, results];
  },
  alerts() {
    const list = alerts().filter(a => !a.hidden), left = unread();
    return [h('div', { class: 'top' }, h('h1', {}, 'Alerts'), h('button', { onclick: () => { view = 'today'; render(); } }, 'Back')),
      left.length && h('div', { class: 'bar' }, h('button', { onclick: () => { markRead(...left.map(a => a.key)); render(); } }, 'Mark all read')),
      list.length ? h('ul', { class: 'list' }, list.map(alertRow)) : h('p', { class: 'empty' }, 'No alerts yet. Set "Remind me" on a task and it will show here when the time comes.')];
  },
  tasks() {
    const g = groupTasks(data.tasks.values()), done = [...data.tasks.values()].filter(t => t.done).sort((a, b) => b.done - a.done);
    return [h('h1', {}, 'Tasks'), quickBar(), !data.tasks.size && h('p', { class: 'empty' }, 'No tasks yet. Type one above, or tap Add for the full form.'),
      section('Overdue', g.overdue.map(taskRow), 'late'), overdueBar(g), section('Due today', g.today.map(taskRow)), section('Next 7 days', g.week.map(taskRow)),
      section('Later', g.later.map(taskRow)), section('No date', g.undated.map(taskRow)),
      done.length && h('details', $('#tasks details')?.open ? { open: '' } : {}, h('summary', {}, `Completed (${done.length})`), h('ul', { class: 'list' }, done.map(taskRow)))];
  },
  work: () => work.page(),
  notes() {
    const notes = [...data.notes.values()].sort(newest);
    return [h('h1', {}, 'Notes'), notes.length ? h('ul', { class: 'list' }, notes.map(noteRow)) : h('p', { class: 'empty' }, 'No notes yet. Tap the microphone, then speak or type.')];
  },
  more() {
    const last = meta('backup'), storage = h('p', { class: 'meta' });
    const picker = h('input', { type: 'file', accept: '.json,.txt', hidden: '', onchange: async e => e.target.files[0] && importBackup(await e.target.files[0].text()) });
    Promise.all([navigator.storage?.persisted?.(), navigator.storage?.estimate?.()]).then(([kept, size]) => {
      storage.textContent = `${kept ? 'Protected from automatic clean-up.' : 'Not yet protected from automatic clean-up, so keep backups.'} About ${((size?.usage || 0) / 1048576).toFixed(1)} megabytes used.`;
    }).catch(() => {});
    return [h('h1', {}, 'More'), installCard(),
      alertCard(), offlineCard(), githubCard(), h('div', { class: 'card' }, h('h2', {}, 'Backup file'), h('p', {}, last ? `Last backup: ${format(last, { dateStyle: 'medium', timeStyle: 'short' })}` : 'No backup yet.'),
        h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: exportBackup }, 'Export backup'), h('button', { onclick: () => picker.click() }, 'Import backup')), picker,
        h('p', { class: 'hint' }, 'In the share sheet, choose "Save to Files". Backups are plain, unlocked files with everything in them, so keep them private. Photos in the Photos tab are not included: save the ones you need to Files. The Work room is included, team names too.'),
        storage, h('p', { class: 'hint' }, 'Deleting the app or clearing its website data erases everything on this phone. Only a backup file or your GitHub copy can bring it back.')),
      widgetCard(),
      h('div', { class: 'card' }, h('h2', {}, 'About'), h('p', {}, VERSION),
        h('p', { class: 'hint' }, 'No tracking. Your data leaves this phone only if you connect GitHub, or hand it to another app yourself. The Work room never goes to GitHub.'))];
  },
};
let query = '';
// The clock does not redraw a page while you type in it, or your words would vanish.
const typing = () => !!document.activeElement?.closest('.page input');
function render() {
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== view;
  for (const b of document.querySelectorAll('nav button')) b.dataset.view === (['alerts', 'search'].includes(view) ? 'today' : view) ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  $('#mic').hidden = !['notes', 'board'].includes(view);
  $('#mic').classList.toggle('raised', view === 'board'); // clear of the board's toolbar
  if (view === 'board') board.render();
  else if (view === 'photos') photo.render();
  else $(`#${view}`).replaceChildren(...pages[view]().flat().filter(Boolean));
  showCounts();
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
const refresh = () => {
  if (document.hidden) return;
  checkAlerts();
  renew();
  saveSoon(3e5); // at most every 5 minutes while you work
  if (['today', 'tasks', 'work'].includes(view) && !typing() && !$('dialog[open]')) render(); else showCounts();
};

// A new version shows by itself, but only on Today with nothing open or half typed. Waiting saves finish first.
let outdated = false, offlineCopy;
function renew() {
  if (outdated && view === 'today' && !document.hidden && !saving && !typing() && !$('dialog[open]') && !$('#today .quick input')?.value) put('meta').then(() => location.reload(), console.error);
}
navigator.serviceWorker?.addEventListener('controllerchange', () => { outdated = true; renew(); });
navigator.serviceWorker?.register('sw.js', { updateViaCache: 'none' }).then(r => { offlineCopy = r; }).catch(error => console.error('Offline mode is not ready', error));
// The internet coming and going changes only the small "No internet" label and when GitHub saves.
for (const event of ['online', 'offline']) addEventListener(event, () => { if (event === 'online') saveSoon(0); if (['today', 'more'].includes(view) && !typing() && !$('dialog[open]')) render(); });
async function start() {
  try {
    const stored = await loadAll();
    for (const s of Object.keys(data)) stored[s].forEach(i => data[s].set(i.id, i));
    // Notes typed straight onto the board before Draft 6 become real notes once, so they show in Notes and search too.
    if (!meta('boardNotes')) {
      const loose = [...data.board.values()].filter(b => b.kind === 'note' && !b.noteId && (b.text || '').trim());
      const notes = loose.map(b => ({ id: crypto.randomUUID(), text: b.text, created: meta('started') || Date.now() }));
      if (notes.length) { await save('notes', ...notes); await save('board', ...loose.map((b, i) => ({ ...b, noteId: notes[i].id, text: '' }))); }
      await setMeta('boardNotes', 1);
    }
    board = initBoard({ items: data.board, save: (...i) => save('board', ...i), remove: ids => remove('board', ...ids), toast, editText,
      noteOf(id) { const n = data.notes.get(id); return n && { text: n.text, when: format(n.created, { dateStyle: 'medium', timeStyle: 'short' }) }; },
      openNote: id => openNote(id ? data.notes.get(id) : undefined),
      editImage(picture, done) { view = 'photos'; render(); photo.openFor(picture, blob => { view = 'board'; render(); done(blob); }); },
      savedView: meta('view'), saveView: v => setMeta('view', v) });
    // The photo library lives on this phone only: it is not in backups or the GitHub copy, so it never marks them as behind.
    photo = initPhoto({ toast, photos: data.photos, openId: meta('photoOpen'), keepOpen: id => setMeta('photoOpen', id),
      savePhoto: (...p) => put('photos', ...p).catch(error => { failed(error); throw error; }), removePhotos: (...ids) => del('photos', ...ids).catch(failed),
      legacy: { photo: meta('photo'), edits: meta('photoEdits') }, dropLegacy: () => { data.meta.delete('photo'); data.meta.delete('photoEdits'); return del('meta', 'photo', 'photoEdits').catch(failed); },
      toBoard(picture) { view = 'board'; render(); board.addImage(picture); } });
    work = initWork({ h, data, saveWork, removeWork, saveTasks: (...t) => save('tasks', ...t), newTask, meta, setMeta, toast, dayText, render, go: v => { view = v; render(); }, share: handOver });
    if (!meta('started')) setMeta('started', Date.now());
    $('nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { view = b.dataset.view; render(); } });
    $('#mic').addEventListener('click', () => openNote());
    render();
    checkAlerts();
    setInterval(refresh, 60000);
    setInterval(checkAlerts, 10000);
    document.addEventListener('click', () => settings().sound && unlock());
    document.addEventListener('visibilitychange', () => {
    if (document.hidden) return saveSoon(3e4);
    offlineCopy?.update().catch(() => {}); // coming back to the app also looks for a new version
    refresh();
  }); // leaving the app is the best moment to save
    saveSoon(0);
    navigator.storage?.persist?.().catch(() => {});
  } catch (error) {
    console.error(error);
    $('main').replaceChildren(h('div', { class: 'page' }, h('h1', {}, 'The app did not open'), h('p', { class: 'empty' }, 'Close it fully and open it again. Nothing has been deleted. In a Private Browsing tab, storage may be unavailable.')));
  }
}
start(); // in a function because waiting at the top of a file needs iOS 15
