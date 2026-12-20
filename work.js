// The Work room: a producer's and designer's desk. Deliverables by show, the team and their load, release dates,
// approvals, an idea inbox, meeting notes that become tasks, and reusable snippets. Plus today's top 3 on Today.
// Everything here stays on this phone. Backup files you export carry it; the GitHub copy never does.
import { addDays, toDate, WORK, ymd } from './logic.js';
import { findTasks, findWhen } from './parse.js';

const PIECES = ['Teaser', 'Trailer', 'Promo', 'Episodic promo', 'Launch promo', 'Announcement', 'Poster', 'Thumbnail', 'Reel', 'Motion poster', 'Lower thirds', 'End credits', 'Supers', 'Bumper', 'Adaptations', 'Other'];
const HANDOVER = ['Final export checked (QC)', 'Project file (PSD, AEP or PRPROJ)', 'Fonts', 'Supers text', 'Music and licences', 'Sent to the channel or client'];
const STATUS_NAMES = { brief: 'Brief', doing: 'In progress', review: 'In review', changes: 'Changes asked', approved: 'Approved', delivered: 'Delivered' };
const VERDICT_NAMES = { waiting: 'Waiting', approved: 'Approved', changes: 'Changes asked', rejected: 'Not approved' };
const TABS = [['deliverables', 'Deliverables'], ['team', 'Team'], ['releases', 'Releases'], ['approvals', 'Approvals'], ['ideas', 'Ideas'], ['meetings', 'Meetings'], ['snippets', 'Snippets']];
const PLATFORMS = ['YouTube', 'Instagram', 'ALTBalaji', 'Kutting', 'TV', 'Facebook', 'Other'];

// A line in meeting notes is an action when it starts like a list item or a to-do, or names someone with @.
export const actionLines = text => text.split(/\r?\n/).map(l => l.trim())
  .filter(l => /^([-*•]|\[ ?\]|todo\b|action\b|ai:|to do\b)/i.test(l) || /(^|\s)@\w/.test(l))
  .map(l => l.replace(/^([-*•]\s*|\[ ?\]\s*|(todo|action|to do)\s*[:-]?\s*|ai:\s*)/i, '').trim()).filter(Boolean);

// "It's a Meal teaser for Naresh by Friday" → a title, a due date, an owner, a show and a piece, from what the app already knows.
export function readDeliverable(line, { people, shows }, now = new Date()) {
  const when = findWhen(line, now), low = ` ${line.toLowerCase()} `;
  const who = people.find(p => new RegExp(`(^|[^\\p{L}])@?${p.name.split(' ')[0].toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'u').test(low));
  const show = shows.find(s => low.includes(s.toLowerCase())) || '';
  const piece = PIECES.find(p => low.includes(` ${p.toLowerCase()}`)) || '';
  // The date words come out, but the rest stays as typed, so "It's a Meal" keeps its name.
  let title = when.rest.replace(/\s+/g, ' ').replace(/(\s+(by|on|at|for|before|till|until|due))+\s*$/i, '').trim() || line.trim();
  if (who) title = title.replace(new RegExp(`\\s*(for|to|by)?\\s*@?${who.name.split(' ')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s,.;])`, 'i'), '').trim() || title;
  title = title.replace(/^@/, '').replace(/\s@(?=\S)/g, ' ');
  return { title: title[0].toUpperCase() + title.slice(1), due: when.date || '', owner: who?.id || '', show, piece };
}

const daysBetween = (from, to) => Math.round((toDate(to) - toDate(from)) / 864e5);

export function initWork({ h, data, saveWork, removeWork, saveTasks, newTask, meta, setMeta, toast, dayText, render, go }) {
  let tab = 'deliverables', show = '', tag = '';
  const all = kind => [...data.work.values()].filter(w => w.kind === kind);
  const people = () => all('person').sort((a, b) => a.name.localeCompare(b.name));
  const personName = id => data.work.get(id)?.name || '';
  const shows = () => [...new Set([...data.work.values()].map(w => w.show).filter(Boolean))].sort();
  const inShow = w => !show || w.show === show;
  const today = () => ymd(new Date());
  const isOpen = d => d.status !== 'delivered';
  const late = d => isOpen(d) && d.due && d.due < today();
  const uid = () => crypto.randomUUID();
  const chip = (label, on, onclick, extra = {}) => h('button', { type: 'button', 'aria-pressed': String(on), onclick, ...extra }, label);
  const section = (title, rows, cls = '') => rows.length ? [h('h2', { class: cls }, title, h('span', {}, String(rows.length))), h('ul', { class: 'list' }, rows)] : [];
  const row = (main, facts, onclick, { tick, cls = '', side } = {}) => h('li', { class: cls },
    tick || null, h('button', { class: `open${tick ? '' : ' pad'}`, onclick }, h('span', {}, main), facts && h('span', { class: 'meta' }, facts)), side || null);
  const save = (...items) => saveWork(...items);
  function forget(item, label) {
    removeWork(item.id);
    render();
    toast(`${label} deleted`, () => { save(item); render(); });
  }
  async function copy(text, what = 'Copied') {
    try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('Could not copy. Please try again.'); }
  }

  // ---- The edit sheet: one form for every kind. Nothing is saved until Done. ----
  const sheet = document.querySelector('#work-sheet'), fieldsBox = document.querySelector('#work-fields'), actionsBox = document.querySelector('#work-actions');
  let editing = null, afterSave = null;
  const input = (label, name, value, props = {}) => h('label', {}, label, h('input', { name, value: value || '', autocomplete: 'off', ...props }));
  const area = (label, name, value, rows = 4) => { const t = h('textarea', { name, rows: String(rows) }); t.value = value || ''; return h('label', {}, label, t); };
  const select = (label, name, value, options) => h('label', {}, label, h('select', { name }, options.map(([v, text]) => {
    const o = h('option', { value: v }, text); if (v === value) o.selected = true; return o;
  })));
  const showField = value => h('label', {}, 'Show', h('input', { name: 'show', value: value || '', list: 'work-shows', autocomplete: 'off', placeholder: "Like: It's a Meal" }),
    h('datalist', { id: 'work-shows' }, shows().map(s => h('option', { value: s }))));
  const personField = (label, name, value) => select(label, name, value, [['', 'Nobody yet'], ...people().map(p => [p.id, `${p.name}${p.role ? `, ${p.role}` : ''}`])]);
  const stepsField = list => {
    const box = h('ul', { class: 'checks' }), add = h('input', { placeholder: 'Add a handover item', maxlength: '200', 'aria-label': 'New handover item', autocomplete: 'off', enterkeyhint: 'enter' });
    const draw = () => box.replaceChildren(...list.map(s => h('li', {}, h('label', { class: 'check' },
      h('input', { type: 'checkbox', ...(s.done ? { checked: '' } : {}), onchange: e => { s.done = e.target.checked; } }), h('span', {}, s.text)),
    h('button', { type: 'button', class: 'quiet', 'aria-label': `Remove ${s.text}`, onclick: () => { list.splice(list.indexOf(s), 1); draw(); } }, '×'))));
    const push = () => { if (add.value.trim()) { list.push({ id: uid(), text: add.value.trim().slice(0, 200), done: false }); add.value = ''; draw(); } };
    add.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); push(); } });
    draw();
    return h('fieldset', {}, h('legend', {}, 'Handover checklist'), box, h('div', { class: 'add-step' }, add, h('button', { type: 'button', onclick: push }, 'Add')));
  };
  const FORMS = {
    deliverable: w => [input('What is it?', 'title', w.title, { maxlength: '200', placeholder: "Like: It's a Meal host teaser" }), showField(w.show),
      h('div', { class: 'pair' }, select('Piece', 'piece', w.piece, [['', 'Pick one'], ...PIECES.map(p => [p, p])]), personField('Who is on it', 'owner', w.owner)),
      h('div', { class: 'pair' }, input('Due', 'due', w.due, { type: 'date' }), select('Status', 'status', w.status, Object.entries(STATUS_NAMES))),
      stepsField(w.steps), input('Where the files are', 'files', w.files, { maxlength: '500', placeholder: 'Like: Drive > Its a Meal > Teaser v3' }), area('Notes', 'notes', w.notes)],
    person: w => [input('Name', 'name', w.name, { maxlength: '80' }), input('Role and what they handle', 'role', w.role, { maxlength: '120', placeholder: 'Like: motion graphics, lower thirds, end credits' }), area('Notes', 'notes', w.notes),
      ...personLoad(w)],
    release: w => [input('What goes out?', 'title', w.title, { maxlength: '200', placeholder: "Like: It's a Meal episode 1 promo" }), showField(w.show),
      h('div', { class: 'pair' }, input('Date', 'date', w.date, { type: 'date' }), input('Time', 'time', w.time, { type: 'time' })),
      input('Where', 'platform', w.platform, { list: 'work-platforms', maxlength: '80' }), h('datalist', { id: 'work-platforms' }, PLATFORMS.map(p => h('option', { value: p }))), area('Notes', 'notes', w.notes)],
    approval: w => [input('What was sent?', 'what', w.what, { maxlength: '200', placeholder: 'Like: Teaser cut 2' }), showField(w.show), input('Sent to', 'to', w.to, { maxlength: '80' }),
      h('div', { class: 'pair' }, input('Sent on', 'sent', w.sent, { type: 'date' }), select('Answer', 'verdict', w.verdict, Object.entries(VERDICT_NAMES))),
      input('Answered on', 'decided', w.decided, { type: 'date' }), area('Feedback', 'notes', w.notes)],
    idea: w => [area('The idea', 'text', w.text, 6), showField(w.show), input('Tags, separated by commas', 'tags', (w.tags || []).join(', '), { placeholder: 'Like: teaser, funny, launch' })],
    meeting: w => [input('Meeting', 'title', w.title, { maxlength: '200', placeholder: 'Like: Monday promo review' }), showField(w.show), input('Date', 'date', w.date, { type: 'date' }),
      area('Notes. Start a line with - or @name to mark an action.', 'text', w.text, 10)],
    snippet: w => [input('Name', 'title', w.title, { maxlength: '80', placeholder: 'Like: Launch caption, Hindi' }), select('Kind', 'group', w.group, WORK.groups.map(g => [g, g])),
      area('Text', 'text', w.text, 8), showField(w.show)],
  };
  const NAMES = { deliverable: 'deliverable', person: 'team member', release: 'release date', approval: 'approval', idea: 'idea', meeting: 'meeting', snippet: 'snippet' };
  const required = { deliverable: 'title', person: 'name', release: 'title', approval: 'what', idea: 'text', meeting: 'title', snippet: 'text' };
  function personLoad(w) {
    if (!w.id || !data.work.has(w.id)) return [];
    const mine = all('deliverable').filter(d => d.owner === w.id && isOpen(d)).sort(byDue);
    return [h('h3', {}, mine.length ? `On their plate (${mine.length})` : 'Nothing open for them'),
      mine.length ? h('ul', { class: 'plain' }, mine.map(d => h('li', { class: late(d) ? 'late' : '' }, `${d.title}${d.due ? `, ${dayText(d.due)}` : ''} · ${STATUS_NAMES[d.status]}`))) : null];
  }
  const EXTRA = {
    deliverable: w => [w.status !== 'delivered' && ['Mark delivered', () => { commit({ status: 'delivered', done: Date.now() }); }],
      ['Send for approval', () => { commit({ status: 'review' }); const item = { id: uid(), kind: 'approval', what: w.title, show: w.show, to: '', sent: today(), verdict: 'waiting', decided: '', notes: '', created: Date.now() }; save(item); toast('Added to Approvals'); }]],
    person: w => [['Give them a deliverable', () => { sheet.close('cancel'); open('deliverable', { owner: w.id }); }]],
    idea: w => [['Turn into a deliverable', () => { sheet.close('cancel'); open('deliverable', { title: w.text.split('\n')[0].slice(0, 200), show: w.show }); }],
      ['Copy', () => copy(w.text)]],
    meeting: w => [['Make tasks from action lines', () => { const saved = commit({}, true); if (saved) makeTasks(saved); }]],
    snippet: w => [['Copy', () => useSnippet({ ...w, text: sheet.querySelector('[name=text]').value })]],
  };
  const fresh = (kind, preset = {}) => ({ id: uid(), kind, show: show || '', created: Date.now(),
    ...{ deliverable: { title: '', piece: '', owner: '', due: '', status: 'brief', files: '', notes: '', steps: HANDOVER.map(text => ({ id: uid(), text, done: false })), done: null },
      person: { name: '', role: '', notes: '' }, release: { title: '', date: '', time: '', platform: '', notes: '' },
      approval: { what: '', to: '', sent: today(), verdict: 'waiting', decided: '', notes: '' }, idea: { text: '', tags: [], star: false },
      meeting: { title: '', date: today(), text: '', made: [] }, snippet: { title: '', text: '', group: 'Captions', uses: 0 } }[kind], ...preset });
  function open(kind, preset, item) {
    editing = item ? JSON.parse(JSON.stringify(item)) : fresh(kind, preset);
    const isNew = !item;
    document.querySelector('#work-heading').textContent = `${isNew ? 'New' : 'Edit'} ${NAMES[kind]}`;
    fieldsBox.replaceChildren(...FORMS[kind](editing).flat().filter(Boolean));
    actionsBox.replaceChildren(...(EXTRA[kind]?.(editing) || []).filter(Boolean).map(([label, act]) => h('button', { type: 'button', onclick: act }, label)));
    actionsBox.hidden = !actionsBox.children.length;
    document.querySelector('#work-delete').hidden = isNew;
    document.querySelector('#work-delete').textContent = `Delete ${NAMES[kind]}`;
    sheet.returnValue = '';
    sheet.showModal();
    fieldsBox.querySelector('input, textarea')?.focus({ preventScroll: true });
  }
  // Reads the form into the item. "stay" keeps the sheet open.
  function commit(changes = {}, stay = false) {
    const f = sheet.querySelector('form').elements, item = { ...editing };
    for (const el of f) if (el.name && el.name in item && el.type !== 'checkbox') item[el.name] = el.value;
    if (item.kind === 'idea') item.tags = (f.tags?.value || '').split(',').map(t => t.trim().replace(/^#/, '')).filter(Boolean).slice(0, 10);
    if (item.kind === 'release' && !item.date) item.time = '';
    if (item.kind === 'approval' && item.verdict !== 'waiting' && !item.decided) item.decided = today();
    if (item.kind === 'deliverable' && changes.status === undefined && item.status === 'delivered' && !item.done) item.done = Date.now();
    if (item.kind === 'deliverable' && item.status !== 'delivered' && changes.status === undefined) item.done = null;
    Object.assign(item, changes);
    if (!String(item[required[item.kind]] || '').trim()) { toast(`Please fill in ${({ title: 'the title', name: 'the name', what: 'what was sent', text: 'the text' })[required[item.kind]]}.`); return null; }
    editing = item;
    save(item);
    if (!stay) sheet.close('saved');
    render();
    return item;
  }
  // Done checks the form first, so a missing title keeps the sheet open instead of losing what was typed.
  document.querySelector('#work-done').addEventListener('click', () => commit());
  sheet.querySelector('form').addEventListener('submit', e => { if (e.submitter?.value !== 'cancel') e.preventDefault(); }); // Enter in a field does not close it
  document.querySelector('#work-delete').addEventListener('click', () => {
    const item = data.work.get(editing.id);
    sheet.close('cancel');
    if (item) forget(item, capitalise(NAMES[item.kind]));
  });
  const capitalise = s => s[0].toUpperCase() + s.slice(1);

  // ---- Meeting notes to tasks ----
  function makeTasks(meeting) {
    const lines = actionLines(meeting.text).filter(l => !meeting.made.includes(l));
    if (!lines.length) return toast(meeting.made.length ? 'Every action line already has a task.' : 'No action lines found. Start a line with - or @name.');
    const tasks = lines.map(line => {
      const [found] = findTasks(line);
      return { ...newTask(), title: (found?.title || line).replace(/^@/, '').slice(0, 300), date: found?.date || '', time: found?.time || '', remind: found?.time ? '0' : '',
        anchorDay: found?.date ? toDate(found.date).getDate() : null, notes: `From ${meeting.title}${meeting.date ? `, ${dayText(meeting.date)}` : ''}` };
    });
    saveTasks(...tasks);
    const updated = { ...meeting, made: [...meeting.made, ...lines].slice(-200) };
    save(updated);
    editing = updated;
    toast(`${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'} added to Tasks`);
    render();
  }
  function useSnippet(s) {
    copy(s.text, 'Copied. Paste it where you need it.');
    if (data.work.has(s.id)) save({ ...data.work.get(s.id), uses: (data.work.get(s.id).uses || 0) + 1 });
  }

  // ---- Sorting and wording ----
  const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.created - b.created;
  const doneSteps = d => d.steps?.length ? `${d.steps.filter(s => s.done).length}/${d.steps.length} handed over` : '';
  const ago = date => { const n = daysBetween(date, today()); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };
  const until = date => { const n = daysBetween(today(), date); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 0 ? `${-n} days ago` : `in ${n} days`; };
  function deliverableRow(d) {
    const facts = [d.piece, personName(d.owner) || 'No owner', !show && d.show, d.due && `${late(d) ? 'Was due' : 'Due'} ${dayText(d.due)}`, STATUS_NAMES[d.status], isOpen(d) && doneSteps(d)].filter(Boolean).join(' · ');
    const tick = h('button', { class: 'tick', 'aria-label': `${isOpen(d) ? 'Mark delivered' : 'Mark not delivered'}: ${d.title}`, onclick: () => {
      const before = d;
      save(isOpen(d) ? { ...d, status: 'delivered', done: Date.now() } : { ...d, status: 'approved', done: null });
      render();
      if (isOpen(before)) toast('Delivered', () => { save(before); render(); });
    } });
    return row(d.title, facts, () => open('deliverable', null, d), { tick, cls: `${isOpen(d) ? '' : 'done'} st-${d.status}` });
  }

  // ---- The pages ----
  const quick = (placeholder, label, onadd, cta = 'Add') => {
    const box = h('input', { placeholder, 'aria-label': label, maxlength: '300', autocomplete: 'off', enterkeyhint: 'done' });
    return h('form', { class: 'quick', onsubmit: e => { e.preventDefault(); onadd(box.value.trim()); box.value = ''; } }, box, h('button', { class: 'primary' }, cta));
  };
  const PAGES = {
    deliverables() {
      const list = all('deliverable').filter(inShow), open_ = list.filter(isOpen).sort(byDue), done = list.filter(d => !isOpen(d)).sort((a, b) => (b.done || 0) - (a.done || 0));
      const t = today(), week = addDays(t, 7);
      return [quick('New piece, like: Meal teaser for Naresh by Friday', 'New deliverable. Leave empty for the full form.', line => {
        if (!line) return open('deliverable');
        const found = readDeliverable(line, { people: people(), shows: shows() });
        const item = fresh('deliverable', { ...found, show: found.show || show });
        save(item);
        render();
        toast(`Added: ${item.title}${item.owner ? ` for ${personName(item.owner)}` : ''}${item.due ? `, ${dayText(item.due)}` : ''}`, () => { removeWork(item.id); render(); });
      }),
      !list.length && h('p', { class: 'empty' }, 'Track every piece here: who has it, when it is due, where it stands, and whether the fonts, project files and supers were handed over.'),
      section('Overdue', open_.filter(late).map(deliverableRow), 'late'),
      section('Due this week', open_.filter(d => d.due && d.due >= t && d.due <= week).map(deliverableRow)),
      section('Later', open_.filter(d => d.due > week).map(deliverableRow)),
      section('No date', open_.filter(d => !d.due).map(deliverableRow)),
      done.length && h('details', {}, h('summary', {}, `Delivered (${done.length})`), h('ul', { class: 'list' }, done.slice(0, 100).map(deliverableRow)))];
    },
    team() {
      const list = people(), dels = all('deliverable').filter(isOpen), t = today(), week = addDays(t, 7);
      const unowned = dels.filter(d => !d.owner || !data.work.has(d.owner));
      const most = Math.max(1, ...list.map(p => dels.filter(d => d.owner === p.id).length));
      const personRow = p => {
        const mine = dels.filter(d => d.owner === p.id), lateN = mine.filter(late).length, soon = mine.filter(d => d.due && d.due >= t && d.due <= week).length;
        const load = h('span', { class: 'load', 'aria-hidden': 'true' }, h('i'));
        load.firstChild.style.width = `${Math.round((mine.length / most) * 100)}%`;
        return h('li', {}, h('button', { class: 'open pad', onclick: () => open('person', null, p) }, h('span', {}, p.name),
          h('span', { class: 'meta' }, [p.role, `${mine.length} open`, lateN && `${lateN} late`, soon && `${soon} due this week`].filter(Boolean).join(' · ')), load),
        h('button', { class: 'side', 'aria-label': `Give ${p.name} a deliverable`, onclick: () => open('deliverable', { owner: p.id }) }, 'Assign'));
      };
      const paste = h('textarea', { rows: '4', placeholder: 'One person a line, like:\nMandar - motion graphics, end credits\nShihab - posters, thumbnails', 'aria-label': 'Add several people, one a line' });
      return [!list.length && h('p', { class: 'empty' }, 'Add your team once. Then each piece can have an owner, and you can see who is free and who is stretched.'),
        list.length && h('ul', { class: 'list' }, list.map(personRow)),
        unowned.length && h('div', { class: 'banner' }, h('p', {}, `${unowned.length} open ${unowned.length === 1 ? 'piece has' : 'pieces have'} nobody on ${unowned.length === 1 ? 'it' : 'them'}.`),
          h('div', { class: 'bar' }, h('button', { onclick: () => { tab = 'deliverables'; render(); } }, 'See deliverables'))),
        h('details', list.length ? {} : { open: '' }, h('summary', {}, 'Add people'), h('div', { class: 'stack' }, paste,
          h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => {
            const added = paste.value.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => { const [name, ...role] = l.split(/\s+[-–:]\s+|\s*[-–:]\s+/); return fresh('person', { name: name.trim().slice(0, 80), role: role.join(' - ').trim().slice(0, 120) }); })
              .filter((p, i, list) => p.name && !people().some(x => x.name.toLowerCase() === p.name.toLowerCase()) && list.findIndex(x => x.name.toLowerCase() === p.name.toLowerCase()) === i);
            if (!added.length) return toast('Type at least one new name.');
            save(...added); render(); toast(`${added.length} added to your team`, () => { removeWork(...added.map(p => p.id)); render(); });
          } }, 'Add to team'), h('button', { onclick: () => open('person') }, 'One person, full form')),
          h('p', { class: 'hint' }, 'Names and roles stay on this phone. They are never sent to GitHub.')))];
    },
    releases() {
      const list = all('release').filter(inShow).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '').localeCompare(b.time || '')), t = today();
      const next = list.filter(r => !r.date || r.date >= t), past = list.filter(r => r.date && r.date < t).reverse();
      const relRow = r => row(r.title, [r.date ? `${dayText(r.date)}${r.time ? `, ${r.time}` : ''} (${until(r.date)})` : 'No date yet', r.platform, !show && r.show].filter(Boolean).join(' · '), () => open('release', null, r), { cls: r.date === t ? 'today' : '' });
      return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => open('release') }, 'Add release date')),
        !list.length && h('p', { class: 'empty' }, 'Keep every drop date here: promos, episodes, posters and announcements, by show.'),
        section('Coming up', next.map(relRow)), past.length && h('details', {}, h('summary', {}, `Already out (${past.length})`), h('ul', { class: 'list' }, past.slice(0, 100).map(relRow)))];
    },
    approvals() {
      const list = all('approval').filter(inShow), waiting = list.filter(a => a.verdict === 'waiting').sort((a, b) => (a.sent || '').localeCompare(b.sent || ''));
      const answered = list.filter(a => a.verdict !== 'waiting').sort((a, b) => (b.decided || '').localeCompare(a.decided || ''));
      const answer = (a, verdict) => { const before = a; save({ ...a, verdict, decided: today() }); render(); toast(VERDICT_NAMES[verdict], () => { save(before); render(); }); };
      const apRow = a => {
        const old = a.verdict === 'waiting' && a.sent && daysBetween(a.sent, today()) >= 2;
        return h('li', { class: old ? 'stale' : '' }, h('button', { class: 'open pad', onclick: () => open('approval', null, a) }, h('span', {}, a.what),
          h('span', { class: 'meta' }, [a.to && `To ${a.to}`, a.sent && `sent ${ago(a.sent)}`, a.verdict !== 'waiting' && `${VERDICT_NAMES[a.verdict]}${a.decided ? ` ${ago(a.decided)}` : ''}`, !show && a.show].filter(Boolean).join(' · '))),
        a.verdict === 'waiting' && h('div', { class: 'answers' }, h('button', { 'aria-label': `Approved: ${a.what}`, onclick: () => answer(a, 'approved') }, 'Yes'), h('button', { 'aria-label': `Changes asked: ${a.what}`, onclick: () => answer(a, 'changes') }, 'Changes')));
      };
      return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => open('approval') }, 'Log something sent')),
        !list.length && h('p', { class: 'empty' }, 'Log each cut, poster or deck you send for approval. Anything waiting 2 days or more is marked so you remember to follow up.'),
        section('Waiting for an answer', waiting.map(apRow)), section('Answered', answered.slice(0, 60).map(apRow))];
    },
    ideas() {
      const list = all('idea').filter(inShow), tags = [...new Set(list.flatMap(i => i.tags))].sort();
      if (tag && !tags.includes(tag)) tag = '';
      const shown = list.filter(i => !tag || i.tags.includes(tag)).sort((a, b) => b.star - a.star || b.created - a.created);
      const ideaRow = i => h('li', {}, h('button', { class: 'star', 'aria-pressed': String(i.star), 'aria-label': `${i.star ? 'Unstar' : 'Star'}: ${i.text.slice(0, 40)}`, onclick: () => { save({ ...i, star: !i.star }); render(); } }, i.star ? '★' : '☆'),
        h('button', { class: 'open', onclick: () => open('idea', null, i) }, h('span', { class: 'text' }, i.text), h('span', { class: 'meta' }, [!show && i.show, i.tags.map(t => `#${t}`).join(' '), dayText(ymd(new Date(i.created)))].filter(Boolean).join(' · '))));
      return [quick('Promo idea. Add #tags', 'New idea', text => {
        if (!text) return open('idea');
        const tagsIn = [...text.matchAll(/#([\p{L}\p{N}_-]+)/gu)].map(m => m[1].toLowerCase()), found = shows().find(s => text.toLowerCase().includes(s.toLowerCase()));
        const item = fresh('idea', { text: text.replace(/\s*#[\p{L}\p{N}_-]+/gu, '').trim() || text, tags: [...new Set(tagsIn)].slice(0, 10), show: show || found || '' });
        save(item); render(); toast('Idea saved', () => { removeWork(item.id); render(); });
      }, 'Save'),
      tags.length > 0 && h('div', { class: 'chips' }, chip('All', !tag, () => { tag = ''; render(); }), tags.map(t => chip(`#${t}`, tag === t, () => { tag = tag === t ? '' : t; render(); }))),
      !list.length && h('p', { class: 'empty' }, 'Catch promo concepts the moment they come. Star the strong ones, then turn them into deliverables.'),
      shown.length ? h('ul', { class: 'list ideas' }, shown.map(ideaRow)) : null];
    },
    meetings() {
      const list = all('meeting').filter(inShow).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created - a.created);
      const mRow = m => { const left = actionLines(m.text).filter(l => !m.made.includes(l)).length;
        return row(m.title, [m.date && dayText(m.date), !show && m.show, left ? `${left} action ${left === 1 ? 'line' : 'lines'} without a task` : m.made.length && `${m.made.length} tasks made`].filter(Boolean).join(' · '), () => open('meeting', null, m)); };
      return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => open('meeting') }, 'New meeting notes')),
        !list.length && h('p', { class: 'empty' }, 'Take notes in a meeting. Start a line with - or @name, then tap "Make tasks from action lines" to put them in Tasks with any dates you wrote.'),
        list.length ? h('ul', { class: 'list' }, list.map(mRow)) : null];
    },
    snippets() {
      const list = all('snippet').filter(s => !show || !s.show || s.show === show);
      const groups = WORK.groups.map(g => [g, list.filter(s => s.group === g).sort((a, b) => b.uses - a.uses || a.title.localeCompare(b.title))]);
      const sRow = s => h('li', {}, h('button', { class: 'open pad', onclick: () => open('snippet', null, s) }, h('span', {}, s.title || s.text.split('\n')[0].slice(0, 60)), h('span', { class: 'meta text' }, s.text)),
        h('button', { class: 'side', 'aria-label': `Copy ${s.title || 'snippet'}`, onclick: () => useSnippet(s) }, 'Copy'));
      return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => open('snippet') }, 'New snippet')),
        !list.length && h('p', { class: 'empty' }, 'Save the supers, captions, hashtag sets and replies you type again and again. One tap copies them.'),
        ...groups.flatMap(([g, rows]) => section(g, rows.map(sRow)))];
    },
  };

  // A plain-text status for a show or for everything, ready to paste into a message or mail.
  function summary() {
    const t = today(), week = addDays(t, 7), weekAgo = addDays(t, -7), lines = [`Status, ${dayText(t)}${show ? ` · ${show}` : ''}`];
    const by = kind => all(kind).filter(inShow);
    const groups = show ? [show] : [...new Set([...by('deliverable'), ...by('release'), ...by('approval')].map(w => w.show))].sort((a, b) => (a || '~').localeCompare(b || '~'));
    for (const s of groups) {
      const of = list => list.filter(w => w.show === s);
      const dels = of(by('deliverable')), open_ = dels.filter(isOpen).sort(byDue), done = dels.filter(d => !isOpen(d) && d.done && ymd(new Date(d.done)) >= weekAgo);
      const rel = of(by('release')).filter(r => r.date >= t && r.date <= week), wait = of(by('approval')).filter(a => a.verdict === 'waiting');
      if (!open_.length && !done.length && !rel.length && !wait.length) continue;
      if (!show) lines.push('', s || 'No show');
      done.forEach(d => lines.push(`Delivered: ${d.title}`));
      open_.forEach(d => lines.push(`${late(d) ? 'LATE' : STATUS_NAMES[d.status]}: ${d.title}${d.owner ? ` (${personName(d.owner)})` : ''}${d.due ? `, due ${dayText(d.due)}` : ''}`));
      wait.forEach(a => lines.push(`Waiting for approval: ${a.what}${a.to ? ` from ${a.to}` : ''}${a.sent ? `, sent ${ago(a.sent)}` : ''}`));
      rel.forEach(r => lines.push(`Goes out: ${r.title}, ${dayText(r.date)}${r.platform ? ` on ${r.platform}` : ''}`));
    }
    return lines.length > 1 ? lines.join('\n') : '';
  }

  function page() {
    const s = shows();
    if (show && !s.includes(show)) show = '';
    return [h('div', { class: 'top' }, h('h1', {}, 'Work'), h('button', { onclick: () => { const text = summary(); text ? copy(text, 'Status copied. Paste it in a message or mail.') : toast('Nothing to report yet.'); } }, 'Copy status')),
      s.length > 0 && h('div', { class: 'chips shows', role: 'group', 'aria-label': 'Show' }, chip('All shows', !show, () => { show = ''; render(); }), s.map(x => chip(x, show === x, () => { show = show === x ? '' : x; render(); }))),
      h('div', { class: 'tabs', role: 'group', 'aria-label': 'Part' }, TABS.map(([key, label]) => chip(label, tab === key, () => { tab = key; render(); }, { class: 'tab' }))),
      ...PAGES[tab]()];
  }

  // ---- Today: the top 3, and what is due ----
  function focusState() {
    const f = meta('focus');
    return f?.day === today() ? f : { day: today(), items: [], carried: f?.items?.filter(i => !i.done && i.text) || [] };
  }
  const keepFocus = f => setMeta('focus', { day: f.day, items: f.items.slice(0, 3) });
  function suggestions() {
    const t = today(), ideas = [];
    all('deliverable').filter(isOpen).filter(d => d.due && d.due <= t).sort(byDue).forEach(d => ideas.push(`${late(d) ? 'Finish (late)' : 'Finish'}: ${d.title}`));
    all('approval').filter(a => a.verdict === 'waiting' && a.sent && daysBetween(a.sent, t) >= 2).forEach(a => ideas.push(`Follow up on approval: ${a.what}`));
    [...data.tasks.values()].filter(x => !x.done && x.date && x.date <= t).sort((a, b) => (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1) || a.date.localeCompare(b.date)).forEach(x => ideas.push(x.title));
    all('release').filter(r => r.date === addDays(t, 1)).forEach(r => ideas.push(`Check everything is ready: ${r.title} goes out tomorrow`));
    return [...new Set(ideas)];
  }
  function focusCard() {
    const f = focusState(), items = f.items;
    const slot = i => {
      const item = items[i];
      if (item) return h('li', { class: item.done ? 'done' : '' },
        h('button', { class: 'tick', 'aria-label': `${item.done ? 'Not done' : 'Done'}: ${item.text}`, onclick: () => { item.done = !item.done; keepFocus(f); render(); } }),
        h('span', { class: 'open pad' }, h('span', {}, item.text)),
        h('button', { class: 'side', 'aria-label': `Remove ${item.text}`, onclick: () => { items.splice(i, 1); keepFocus(f); render(); } }, '×'));
      const box = h('input', { placeholder: `Focus ${i + 1}`, 'aria-label': `Focus ${i + 1}`, maxlength: '200', autocomplete: 'off', enterkeyhint: 'done' });
      return h('li', {}, h('form', { class: 'quick slot', onsubmit: e => { e.preventDefault(); if (box.value.trim()) { items.push({ text: box.value.trim(), done: false }); keepFocus(f); render(); } } }, box));
    };
    const open_ = 3 - items.length, ideas = suggestions().filter(s => !items.some(i => i.text === s));
    const done = items.filter(i => i.done).length;
    return h('div', { class: 'card focus' }, h('div', { class: 'top' }, h('h2', {}, "Today's top 3"), items.length ? h('span', { class: 'meta' }, `${done} of ${items.length} done`) : null),
      h('ul', { class: 'list' }, [0, 1, 2].filter(i => i < items.length || i === items.length).map(slot)),
      open_ > 0 && (f.carried?.length || ideas.length) ? h('div', { class: 'bar' },
        f.carried?.length ? h('button', { onclick: () => { f.items = [...items, ...f.carried.map(c => ({ text: c.text, done: false }))].slice(0, 3); keepFocus(f); render(); } }, `Carry over ${Math.min(open_, f.carried.length)} from before`) : null,
        ideas.length ? h('button', { onclick: () => { f.items = [...items, ...ideas.slice(0, open_).map(text => ({ text, done: false }))]; keepFocus(f); render(); } }, 'Suggest from what is due') : null) : null,
      done === 3 && h('p', { class: 'hint' }, 'All three done. Anything else today is a bonus.'));
  }
  function todayParts() {
    const t = today(), dels = all('deliverable').filter(isOpen), due = dels.filter(d => d.due && d.due <= t).sort(byDue);
    const rel = all('release').filter(r => r.date >= t && r.date <= addDays(t, 2)).sort((a, b) => a.date.localeCompare(b.date));
    const waiting = all('approval').filter(a => a.verdict === 'waiting' && a.sent && daysBetween(a.sent, t) >= 2);
    const goTo = to => () => { tab = to; show = ''; go('work'); };
    return [section('Pieces due', due.map(deliverableRow), due.some(late) ? 'late' : ''),
      rel.length && h('div', { class: 'banner' }, h('p', {}, rel.map(r => `${r.title} goes out ${until(r.date)}${r.platform ? ` on ${r.platform}` : ''}.`).join(' ')),
        h('div', { class: 'bar' }, h('button', { onclick: goTo('releases') }, 'See releases'))),
      waiting.length && h('div', { class: 'banner' }, h('p', {}, `${waiting.length} ${waiting.length === 1 ? 'approval has' : 'approvals have'} waited 2 days or more.`),
        h('div', { class: 'bar' }, h('button', { onclick: goTo('approvals') }, 'See approvals')))];
  }
  // For search: deliverables, ideas, meetings and snippets that match every word.
  function find(words) {
    const has = s => words.every(w => s.toLowerCase().includes(w));
    const hits = [...data.work.values()].filter(w => has([w.title, w.text, w.name, w.role, w.what, w.notes, w.show, w.files, (w.tags || []).join(' ')].filter(Boolean).join(' ')));
    const label = { deliverable: 'Deliverable', person: 'Team', release: 'Release', approval: 'Approval', idea: 'Idea', meeting: 'Meeting', snippet: 'Snippet' };
    return hits.slice(0, 50).map(w => row(w.title || w.name || w.what || w.text.slice(0, 80), [label[w.kind], w.show].filter(Boolean).join(' · '), () => open(w.kind, null, w)));
  }
  return { page, focusCard, todayParts, find, summary, open };
}
