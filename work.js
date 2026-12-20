// The Work room: a producer's and designer's desk. Deliverables by show, the team and their load, release dates,
// approvals, an idea inbox, meeting notes that become tasks, and reusable snippets. Plus today's top 3 on Today.
// Everything here stays on this phone. Backup files you export carry it; the GitHub copy never does.
import { addDays, toDate, WORK, ymd } from './logic.js';
import { findTasks, findWhen } from './parse.js';
import { calendarFile } from './calendar.js';

const PIECES = ['Teaser', 'Trailer', 'Promo', 'Episodic promo', 'Launch promo', 'Announcement', 'Poster', 'Thumbnail', 'Reel', 'Motion poster', 'Lower thirds', 'End credits', 'Supers', 'Bumper', 'Adaptations', 'Other'];
const HANDOVER = ['Final export checked (QC)', 'Project file (PSD, AEP or PRPROJ)', 'Fonts', 'Supers text', 'Music and licences', 'Sent to the channel or client'];
const STATUS_NAMES = { brief: 'Brief', doing: 'In progress', review: 'In review', changes: 'Changes asked', approved: 'Approved', delivered: 'Delivered' };
const VERDICT_NAMES = { waiting: 'Waiting', approved: 'Approved', changes: 'Changes asked', rejected: 'Not approved' };
const TABS = [['overview', 'Overview'], ['deliverables', 'Deliverables'], ['shows', 'Show kits'], ['team', 'Team'], ['contacts', 'Contacts'], ['transfers', 'Files'], ['money', 'Money'], ['releases', 'Releases'], ['shoots', 'Shoots'], ['approvals', 'Approvals'], ['ideas', 'Ideas'], ['meetings', 'Meetings'], ['snippets', 'Snippets']];
const SHOOT_LIST = ['Location and permissions booked', 'Camera, lenses and batteries', 'Sound kit', 'Lights', 'Props and wardrobe', 'Script and shot list', 'Call times sent to talent and crew', 'Drives for backup'];
const MONEY_NAMES = { estimate: 'Estimate', committed: 'Agreed', paid: 'Paid' };
const REPEATS = [['none', 'Never'], ['daily', 'Every day'], ['weekly', 'Every week']];
// Episode 3 becomes episode 4, so a weekly promo names itself.
export const nextTitle = title => title.replace(/(\b(?:ep|episode|e|part|week|#)\s*\.?\s*)(\d+)/i, (m, lead, n) => lead + (Number(n) + 1));
const DIRECTIONS = { sent: 'I sent it', received: 'I received it', asked: 'I asked for it' };
const VIA = ['WeTransfer', 'Google Drive', 'WhatsApp', 'Mail', 'Hard drive', 'Server', 'Other'];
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

const longDay = date => toDate(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const daysBetween = (from, to) => Math.round((toDate(to) - toDate(from)) / 864e5);

export function initWork({ h, data, saveWork, removeWork, saveTasks, newTask, meta, setMeta, toast, dayText, render, go, share }) {
  let tab = 'overview', show = '', tag = '', day = '', restored = false;
  const all = kind => [...data.work.values()].filter(w => w.kind === kind);
  const people = () => all('person').sort((a, b) => a.name.localeCompare(b.name));
  const personName = id => data.work.get(id)?.name || '';
  const shows = () => [...new Set([...data.work.values()].map(w => (w.kind === 'show' ? w.name : w.show)).filter(Boolean))].sort();
  const kitOf = name => all('show').find(s => s.name === name);
  const inShow = w => !show || w.show === show;
  const today = () => ymd(new Date());
  const isOpen = d => d.status !== 'delivered';
  const late = d => isOpen(d) && d.due && d.due < today();
  const uid = () => crypto.randomUUID();
  const chip = (label, on, onclick, extra = {}, n = 0) => h('button', { type: 'button', 'aria-pressed': String(on), onclick, ...extra }, label, n > 0 && h('b', { class: 'count' }, String(n)));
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
  const stepsField = (list, legend = 'Handover checklist', placeholder = 'Add a handover item') => {
    const box = h('ul', { class: 'checks' }), add = h('input', { placeholder, maxlength: '200', 'aria-label': placeholder, autocomplete: 'off', enterkeyhint: 'enter' });
    const draw = () => box.replaceChildren(...list.map(s => h('li', {}, h('label', { class: 'check' },
      h('input', { type: 'checkbox', ...(s.done ? { checked: '' } : {}), onchange: e => { s.done = e.target.checked; } }), h('span', {}, s.text)),
    h('button', { type: 'button', class: 'quiet', 'aria-label': `Remove ${s.text}`, onclick: () => { list.splice(list.indexOf(s), 1); draw(); } }, '×'))));
    const push = () => { if (add.value.trim()) { list.push({ id: uid(), text: add.value.trim().slice(0, 200), done: false }); add.value = ''; draw(); } };
    add.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); push(); } });
    draw();
    return h('fieldset', {}, h('legend', {}, legend), box, h('div', { class: 'add-step' }, add, h('button', { type: 'button', onclick: push }, 'Add')));
  };
  // Brand colours as hex codes, with a live swatch for each.
  const colourField = list => {
    const box = h('input', { name: 'colours', value: (list || []).join(', '), autocomplete: 'off', autocapitalize: 'off', placeholder: 'Like: #E63946, #1D3557' }), row_ = h('div', { class: 'swatches' });
    const draw = () => row_.replaceChildren(...box.value.split(/[\s,]+/).filter(c => /^#?[0-9a-f]{6}$/i.test(c)).map(c => { const s = h('span', { class: 'swatch', title: c }); s.style.background = c.startsWith('#') ? c : `#${c}`; return s; }));
    box.addEventListener('input', draw); draw();
    return h('label', {}, 'Brand colours (hex codes)', box, row_);
  };
  // Feedback kept by version, so v3 is not judged against notes that were already fixed in v2.
  const feedbackField = w => {
    w.feedback ||= [];
    const box = h('ul', { class: 'plain feedback' }), add = h('textarea', { rows: '2', placeholder: 'Add feedback for this version', 'aria-label': 'New feedback for this version' }), from = h('input', { placeholder: 'From', 'aria-label': 'Feedback from', maxlength: '80', autocomplete: 'off' });
    const draw = () => box.replaceChildren(...[...w.feedback].reverse().map(x => h('li', {}, h('b', {}, `v${x.v}`), ` ${x.from ? `${x.from}, ` : ''}${x.day ? dayText(x.day) : ''}: ${x.text}`)));
    const push = () => { if (!add.value.trim()) return; const v = Number(sheet.querySelector('[name=version]')?.value) || w.version || 1; w.feedback.push({ v, text: add.value.trim().slice(0, 1000), from: from.value.trim(), day: today() }); add.value = ''; draw(); };
    draw();
    return h('fieldset', {}, h('legend', {}, `Feedback${w.feedback.length ? ` (${w.feedback.length})` : ''}`), box, h('div', { class: 'stack' }, add, h('div', { class: 'add-step' }, from, h('button', { type: 'button', onclick: push }, 'Add'))));
  };
  const FORMS = {
    deliverable: w => [input('What is it?', 'title', w.title, { maxlength: '200', placeholder: "Like: It's a Meal host teaser" }), showField(w.show),
      h('div', { class: 'pair' }, select('Piece', 'piece', w.piece, [['', 'Pick one'], ...PIECES.map(p => [p, p])]), personField('Who is on it', 'owner', w.owner)),
      h('div', { class: 'pair' }, input('Due', 'due', w.due, { type: 'date' }), select('Status', 'status', w.status, Object.entries(STATUS_NAMES))),
      select('Repeats', 'repeat', w.repeat || 'none', REPEATS),
      h('div', { class: 'pair' }, input('Version', 'version', String(w.version || 1), { type: 'number', min: '1', max: '999', inputmode: 'numeric' }), input('Length', 'length', w.length, { maxlength: '30', placeholder: 'Like: 30 sec' })),
      h('fieldset', {}, h('legend', {}, 'Sizes'), h('div', { class: 'chips formats' }, WORK.formats.map(f => h('label', { class: 'pill' },
        h('input', { type: 'checkbox', name: 'formats', value: f, ...((w.formats || []).includes(f) ? { checked: '' } : {}) }), h('span', {}, f))))),
      feedbackField(w), stepsField(w.steps), area('References and specs', 'refs', w.refs, 3), input('Where the files are', 'files', w.files, { maxlength: '500', placeholder: 'Like: Drive > Its a Meal > Teaser v3' }), area('Notes', 'notes', w.notes)],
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
    shoot: w => [input('Shoot', 'title', w.title, { maxlength: '200', placeholder: "Like: It's a Meal host promo shoot" }), showField(w.show), input('Date', 'date', w.date, { type: 'date' }),
      h('div', { class: 'pair' }, input('Call time', 'call', w.call, { type: 'time' }), input('Wrap', 'wrap', w.wrap, { type: 'time' })), input('Location', 'place', w.place, { maxlength: '300' }),
      people().length > 0 && h('fieldset', {}, h('legend', {}, 'Your team on it'), h('div', { class: 'chips' }, people().map(p => h('label', { class: 'pill' },
        h('input', { type: 'checkbox', name: 'crew', value: p.id, ...((w.crew || []).includes(p.id) ? { checked: '' } : {}) }), h('span', {}, p.name))))),
      input('Others on set', 'others', w.others, { maxlength: '1000', placeholder: 'Like: host, DOP, makeup' }), stepsField(w.steps, 'Shoot checklist', 'Add to the checklist'), area('Notes', 'notes', w.notes)],
    show: w => [input('Show name', 'name', w.name, { maxlength: '80' }), h('div', { class: 'pair' }, input('Where it plays', 'platform', w.platform, { list: 'work-platforms', maxlength: '80' }), input('Episodes', 'episodes', w.episodes ? String(w.episodes) : '', { type: 'number', min: '0', inputmode: 'numeric' })),
      h('datalist', { id: 'work-platforms' }, PLATFORMS.map(p => h('option', { value: p }))), input('Launch', 'launch', w.launch, { type: 'date' }),
      colourField(w.colours), input('Fonts', 'fonts', w.fonts, { maxlength: '300', placeholder: 'Like: Gotham Bold for titles, Mukta for Hindi supers' }),
      input('Logo and packaging files', 'logo', w.logo, { maxlength: '500', placeholder: 'Like: Drive > Its a Meal > Brand' }), area("Do's and don'ts", 'rules', w.rules, 4),
      area('Usual pieces for each episode or release, one a line, with days before it', 'template', (w.template || []).map(x => `${x.piece} ${x.before}`).join('\n'), 4),
      h('div', { class: 'pair' }, input('Promo budget', 'budget', w.budget ? String(w.budget) : '', { type: 'number', min: '0', step: 'any', inputmode: 'decimal' }), input('Currency', 'currency', w.currency || '₹', { maxlength: '4' })),
      area('Notes', 'notes', w.notes)],
    contact: w => [input('Name', 'name', w.name, { maxlength: '80' }), h('div', { class: 'pair' }, input('Company', 'company', w.company, { maxlength: '80' }), input('Role', 'role', w.role, { maxlength: '80', placeholder: 'Like: channel manager' })),
      h('div', { class: 'pair' }, input('Phone', 'phone', w.phone, { type: 'tel', maxlength: '30' }), input('Email', 'email', w.email, { type: 'email', maxlength: '120', autocapitalize: 'off' })), showField(w.show), area('Notes', 'notes', w.notes)],
    expense: w => [input('What for?', 'what', w.what, { maxlength: '200', placeholder: 'Like: Stock music licence for teaser' }), showField(w.show),
      h('div', { class: 'pair' }, input('Amount', 'amount', w.amount ? String(w.amount) : '', { type: 'number', min: '0', step: 'any', inputmode: 'decimal' }), select('Stage', 'status', w.status, Object.entries(MONEY_NAMES))),
      h('div', { class: 'pair' }, input('To', 'to', w.to, { maxlength: '80', placeholder: 'Like: vendor or freelancer' }), input('Date', 'date', w.date, { type: 'date' })), area('Notes', 'notes', w.notes),
      h('p', { class: 'hint' }, 'This only keeps a record. Nothing here pays anyone.')],
    transfer: w => [input('Which files?', 'what', w.what, { maxlength: '200', placeholder: 'Like: Teaser v3 export and fonts' }), showField(w.show),
      select('What happened', 'direction', w.direction, Object.entries(DIRECTIONS)),
      h('div', { class: 'pair' }, input('With whom', 'who', w.who, { list: 'work-people', maxlength: '80' }), input('How', 'via', w.via, { list: 'work-via', maxlength: '60' })),
      h('datalist', { id: 'work-people' }, people().map(p => h('option', { value: p.name }))), h('datalist', { id: 'work-via' }, VIA.map(v => h('option', { value: v }))),
      input('Date', 'date', w.date, { type: 'date' }), input('Link or folder', 'where', w.where, { maxlength: '500' }),
      h('label', { class: 'check line' }, h('input', { type: 'checkbox', name: 'confirmed', ...(w.confirmed ? { checked: '' } : {}) }), h('span', {}, 'Confirmed: it arrived and opens'))],
    snippet: w => [input('Name', 'title', w.title, { maxlength: '80', placeholder: 'Like: Launch caption, Hindi' }), select('Kind', 'group', w.group, WORK.groups.map(g => [g, g])),
      area('Text', 'text', w.text, 8), showField(w.show)],
  };
  const NAMES = { deliverable: 'deliverable', person: 'team member', release: 'release date', approval: 'approval', idea: 'idea', meeting: 'meeting', snippet: 'snippet', transfer: 'file handover', show: 'show kit', shoot: 'shoot day', contact: 'contact', expense: 'cost' };
  const required = { deliverable: 'title', person: 'name', release: 'title', approval: 'what', idea: 'text', meeting: 'title', snippet: 'text', transfer: 'what', show: 'name', shoot: 'title', contact: 'name', expense: 'what' };
  function personLoad(w) {
    if (!w.id || !data.work.has(w.id)) return [];
    const mine = all('deliverable').filter(d => d.owner === w.id && isOpen(d)).sort(byDue);
    return [h('h3', {}, mine.length ? `On their plate (${mine.length})` : 'Nothing open for them'),
      mine.length ? h('ul', { class: 'plain' }, mine.map(d => h('li', { class: late(d) ? 'late' : '' }, `${d.title}${d.due ? `, ${dayText(d.due)}` : ''} · ${STATUS_NAMES[d.status]}`))) : null];
  }
  const EXTRA = {
    deliverable: w => [w.status !== 'delivered' && ['Mark delivered', () => { const saved = commit({ status: 'delivered', done: Date.now() }); if (saved) repeatAfter(saved); }],
      ['Copy brief', () => { const saved = commit({}, true); if (saved) copy(brief(saved), 'Brief copied. Paste it to your editor.'); }],
      ['New version', () => { const now_ = data.work.get(w.id) || w; commit({ version: (Number(sheet.querySelector('[name=version]').value) || now_.version || 1) + 1, status: 'doing' }); toast('New version started'); }],
      timer()?.id === w.id ? ['Stop the timer', () => { sheet.close('cancel'); stopTimer(); }] : data.work.has(w.id) && w.status !== 'delivered' && ['Start the timer', () => { sheet.close('cancel'); startTimer(w); }],
      ['Log a file handover', () => { const saved = commit({}, true); if (!saved) return; sheet.close('cancel'); open('transfer', { what: `${saved.title} v${saved.version}`, show: saved.show, who: personName(saved.owner), date: today() }); }],
      ['Send for approval', () => { const saved = commit({ status: 'review' }); if (!saved) return; const item = { id: uid(), kind: 'approval', what: `${saved.title}${saved.version > 1 ? ` v${saved.version}` : ''}`, show: saved.show, to: '', sent: today(), verdict: 'waiting', decided: '', notes: '', created: Date.now(), ref: saved.id, v: saved.version || 1 }; save(item); toast('Added to Approvals. Its answer will update this piece.'); }]],
    person: w => [['Give them a deliverable', () => { sheet.close('cancel'); open('deliverable', { owner: w.id }); }],
      data.work.has(w.id) && ['Copy their list', () => copy(personList(w), 'Their list is copied. Paste it in your message to them.')]],
    idea: w => [['Turn into a deliverable', () => { sheet.close('cancel'); open('deliverable', { title: w.text.split('\n')[0].slice(0, 200), show: w.show }); }],
      ['Copy', () => copy(w.text)]],
    meeting: w => [['Make tasks from action lines', () => { const saved = commit({}, true); if (saved) makeTasks(saved); }]],
    show: w => [['Copy the kit', () => { const saved = commit({}, true); if (saved) copy(kitText(saved), 'Kit copied. Paste it to your designer or editor.'); }],
      w.colours?.length > 0 && ['Copy colours', () => copy(w.colours.join(', '), 'Colours copied')],
      w.template?.length > 0 && ['Add the usual pieces', () => { const saved = commit({}, true); if (saved) planBack({ title: saved.name, show: saved.name, date: '' }, true); }],
      data.work.has(w.id) && ['See this show\'s work', () => { sheet.close('cancel'); show = w.name; tab = 'deliverables'; render(); }]],
    shoot: w => [['Copy call sheet', () => { const saved = commit({}, true); if (saved) copy(callSheet(saved), 'Call sheet copied. Paste it in your crew group.'); }],
      ['Add to iPhone Calendar', () => { const saved = commit({}, true); if (saved) toCalendar(saved.date ? [{ id: `shoot-${saved.id}`, title: `Shoot: ${saved.title}`, date: saved.date, time: saved.call, notes: [saved.place, saved.notes].filter(Boolean).join('\n'), repeat: 'none', remind: '1440' }] : []); }]],
    release: w => [['Plan the pieces back from this date', () => { const saved = commit({}, true); if (saved) planBack(saved); }],
      ['Add to iPhone Calendar', () => { const saved = commit({}, true); if (saved) toCalendar(saved.date ? [{ id: `release-${saved.id}`, title: `Goes out: ${saved.title}`, date: saved.date, time: saved.time, notes: [saved.platform, saved.show].filter(Boolean).join(' · '), repeat: 'none', remind: '1440' }] : []); }]],
    snippet: w => [['Copy', () => useSnippet({ ...w, text: sheet.querySelector('[name=text]').value })]],
  };
  const fresh = (kind, preset = {}) => ({ id: uid(), kind, show: show || '', created: Date.now(),
    ...{ deliverable: { title: '', piece: '', owner: '', due: '', status: 'brief', files: '', notes: '', steps: HANDOVER.map(text => ({ id: uid(), text, done: false })), done: null, version: 1, length: '', formats: [], refs: '', spent: 0, log: [], repeat: 'none', feedback: [] },
      person: { name: '', role: '', notes: '' }, release: { title: '', date: '', time: '', platform: '', notes: '' },
      approval: { what: '', to: '', sent: today(), verdict: 'waiting', decided: '', notes: '' }, idea: { text: '', tags: [], star: false },
      meeting: { title: '', date: today(), text: '', made: [] }, snippet: { title: '', text: '', group: 'Captions', uses: 0 },
      show: { name: '', platform: '', launch: '', episodes: 0, colours: [], fonts: '', logo: '', rules: '', notes: '', template: [], budget: 0, currency: '₹' },
      contact: { name: '', company: '', role: '', phone: '', email: '', notes: '' }, expense: { what: '', amount: 0, date: today(), to: '', status: 'estimate', notes: '' },
      shoot: { title: '', date: '', call: '', wrap: '', place: '', crew: [], others: '', steps: SHOOT_LIST.map(text => ({ id: uid(), text, done: false })), notes: '' },
      transfer: { what: '', direction: 'sent', who: '', via: '', date: today(), where: '', confirmed: false } }[kind], ...preset });
  function open(kind, preset, item) {
    editing = item ? { ...fresh(kind), steps: [], ...JSON.parse(JSON.stringify(item)) } : fresh(kind, preset); // an item from an older version gets the newer fields
    const isNew = !item;
    document.querySelector('#work-heading').textContent = `${isNew ? 'New' : 'Edit'} ${NAMES[kind]}`;
    fieldsBox.replaceChildren(...FORMS[kind](editing).flat().filter(Boolean));
    actionsBox.replaceChildren(...(EXTRA[kind]?.(editing) || []).filter(Boolean).map(([label, act]) => h('button', { type: 'button', onclick: act }, label)));
    actionsBox.hidden = !actionsBox.children.length;
    document.querySelector('#work-delete').hidden = isNew;
    document.querySelector('#work-done').hidden = false;
    document.querySelector('#work-delete').textContent = `Delete ${NAMES[kind]}`;
    sheet.returnValue = '';
    sheet.showModal();
    fieldsBox.querySelector('input, textarea')?.focus({ preventScroll: true });
  }
  // Reads the form into the item. "stay" keeps the sheet open.
  function commit(changes = {}, stay = false) {
    const f = sheet.querySelector('form').elements, item = { ...editing };
    for (const el of f) if (el.name && el.name in item && el.type !== 'checkbox') item[el.name] = el.value;
    if (item.kind === 'deliverable') { item.version = Math.max(1, Math.min(999, Math.floor(Number(item.version)) || 1)); item.formats = [...f].filter(el => el.name === 'formats' && el.checked).map(el => el.value); }
    if (item.kind === 'transfer') item.confirmed = !!f.confirmed?.checked;
    if (item.kind === 'expense') item.amount = Math.max(0, Number(item.amount) || 0);
    if (item.kind === 'contact') { item.phone = item.phone.replace(/[^\d+ ()-]/g, ''); item.email = item.email.trim(); }
    if (item.kind === 'shoot') { item.crew = [...f].filter(el => el.name === 'crew' && el.checked).map(el => el.value); if (!item.date) item.call = item.wrap = ''; }
    if (item.kind === 'show') {
      item.colours = String(item.colours).split(/[\s,]+/).filter(c => /^#?[0-9a-f]{6}$/i.test(c)).map(c => (c.startsWith('#') ? c : `#${c}`).toUpperCase()).slice(0, 12);
      item.episodes = Math.max(0, Math.floor(Number(item.episodes)) || 0);
      item.budget = Math.max(0, Number(item.budget) || 0); item.currency = (item.currency || '₹').trim().slice(0, 4) || '₹';
      item.template = String(f.template?.value || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 20).map(l => { const m = l.match(/^(.*?)[\s,:-]+(\d+)\D*$/); return m ? { piece: m[1].trim().slice(0, 60), before: Math.min(60, Number(m[2])) } : { piece: l.slice(0, 60), before: 0 }; }).filter(x => x.piece);
      item.name = item.name.trim(); item.show = item.name;
      const before = data.work.get(item.id);
      if (before && before.name && before.name !== item.name) { // renaming a show renames it on everything filed under it
        const moved = [...data.work.values()].filter(x => x.kind !== 'show' && x.show === before.name).map(x => ({ ...x, show: item.name }));
        if (moved.length) save(...moved);
        if (show === before.name) show = item.name;
      }
    }
    if (item.kind === 'idea') item.tags = (f.tags?.value || '').split(',').map(t => t.trim().replace(/^#/, '')).filter(Boolean).slice(0, 10);
    if (item.kind === 'release' && !item.date) item.time = '';
    if (item.kind === 'approval' && item.verdict !== 'waiting' && !item.decided) item.decided = today();
    if (item.kind === 'approval') syncApproval(item, data.work.get(item.id));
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
  // A brief for the person doing the piece, from what is on the card.
  function brief(d) {
    return [`${d.title}${d.version > 1 ? ` (v${d.version})` : ''}`, d.show && `Show: ${d.show}`, d.piece && `Piece: ${d.piece}`, d.length && `Length: ${d.length}`,
      d.formats?.length && `Sizes: ${d.formats.join(', ')}`, d.due && `Due: ${dayText(d.due)}`, d.refs && `References and specs:\n${d.refs}`, d.notes && `Notes:\n${d.notes}`,
      (d.feedback || []).some(x => x.v === (d.version || 1) - 1) && `Changes asked on v${(d.version || 1) - 1}:\n${d.feedback.filter(x => x.v === (d.version || 1) - 1).map(x => `- ${x.text}`).join('\n')}`,
      (d.feedback || []).some(x => x.v === (d.version || 1)) && `Feedback on this version:\n${d.feedback.filter(x => x.v === (d.version || 1)).map(x => `- ${x.text}`).join('\n')}`,
      d.steps?.length && `Hand over with it:\n${d.steps.map(s => `- ${s.text}`).join('\n')}`, d.files && `Files: ${d.files}`].filter(Boolean).join('\n');
  }
  function personList(p) {
    const mine = all('deliverable').filter(d => d.owner === p.id && isOpen(d)).sort(byDue);
    if (!mine.length) return `Hi ${p.name.split(' ')[0]}, nothing is pending on my list for you right now.`;
    return [`Hi ${p.name.split(' ')[0]}, here is what I have on your plate:`, ...mine.map((d, i) => `${i + 1}. ${d.title}${d.show ? ` (${d.show})` : ''}${d.due ? `, ${late(d) ? 'was due' : 'due'} ${dayText(d.due)}` : ''} · ${STATUS_NAMES[d.status]}`)].join('\n');
  }
  // A spreadsheet file of the deliverables you see, for Excel, Numbers or Google Sheets. It goes only where you send it.
  function exportCsv(list) {
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['Show', 'Deliverable', 'Piece', 'Version', 'Owner', 'Due', 'Status', 'Handed over', 'Files'],
      ...list.map(d => [d.show, d.title, d.piece, d.version, personName(d.owner), d.due, STATUS_NAMES[d.status], doneSteps(d), d.files])];
    const text = '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n'), name = `deliverables-${today()}${show ? `-${show.replace(/[^\w-]+/g, '-')}` : ''}`;
    share([new File([text], `${name}.csv`, { type: 'text/csv' }), new File([text], `${name}.txt`, { type: 'text/plain' })], 'Export').then(ok => ok && toast(`${list.length} ${list.length === 1 ? "piece" : "pieces"} exported. Open the file in Excel, Numbers or Google Sheets.`));
  }
  // ---- Time on a piece. The start time is kept, so the timer survives closing the app. ----
  const timer = () => { const t = meta('timer'); return t && data.work.has(t.id) ? t : null; };
  const hours = min => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`);
  function startTimer(d) {
    if (timer()) stopTimer(true);
    setMeta('timer', { id: d.id, start: Date.now() });
    toast(`Timing: ${d.title}`);
    render();
  }
  function stopTimer(quiet) {
    const t = timer();
    setMeta('timer', null);
    if (!t) return render();
    const d = data.work.get(t.id), min = Math.round((Date.now() - t.start) / 6e4);
    if (min >= 1 && min <= 16 * 60) {
      save({ ...d, spent: (d.spent || 0) + min, log: [...(d.log || []), { day: ymd(new Date(t.start)), min }].slice(-300) });
      if (!quiet) toast(`${hours(min)} added to ${d.title}`);
    } else if (!quiet) toast(min < 1 ? 'Under a minute, so nothing was added.' : 'Over 16 hours, so it looks like the timer was left on. Nothing was added.');
    render();
  }
  function timerBar() {
    const t = timer();
    if (!t) return null;
    const d = data.work.get(t.id), min = Math.max(0, Math.round((Date.now() - t.start) / 6e4));
    return h('div', { class: 'banner timer' }, h('div', { class: 'bar' }, h('span', {}, h('strong', {}, `Timing ${hours(min)}`), ` · ${d.title}`), h('button', { class: 'primary', onclick: () => stopTimer() }, 'Stop')));
  }
  // Minutes logged in the last 7 days, by show.
  function weekHours() {
    const from = addDays(today(), -6), by = new Map();
    for (const d of all('deliverable')) for (const l of d.log || []) if (l.day >= from) by.set(d.show || 'No show', (by.get(d.show || 'No show') || 0) + l.min);
    return [...by].sort((a, b) => b[1] - a[1]);
  }
  // Works back from a release date: each chosen piece gets a due date a set number of days before it.
  const PLAN = [['Announcement', 10], ['Poster', 7], ['Teaser', 6], ['Trailer', 4], ['Thumbnail', 2], ['Episodic promo', 1], ['End credits', 2]];
  // Works back from a date. With a show kit's usual pieces, those come ticked; otherwise a general list to pick from.
  function planBack(r, withDate = false) {
    const kit = kitOf(r.show), usual = kit?.template?.length ? kit.template.map(x => [x.piece, x.before]) : null, list = usual || PLAN;
    if (!r.date && !withDate) return toast('Give the release a date first.');
    const dateBox = withDate && h('input', { type: 'date', name: 'planDate', value: r.date || addDays(today(), 7), 'aria-label': 'Release or episode date' });
    fieldsBox.replaceChildren(h('p', {}, usual ? `${kit.name}'s usual pieces are ticked. Each gets a due date before the date${withDate ? ' below' : ` (${dayText(r.date)})`}. You can change any of them after.`
      : `Pick the pieces for ${r.title}. Each gets a due date before ${r.date ? dayText(r.date) : 'the date below'}. You can change any of them after.`),
    withDate && h('label', {}, 'Release or episode date', dateBox),
    withDate && h('label', {}, 'Name them after', h('input', { name: 'planName', value: r.title, maxlength: '120' })),
    h('ul', { class: 'checks' }, list.map(([piece, before]) => h('li', {}, h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'plan', value: piece, ...(usual ? { checked: '' } : {}) }),
      h('span', {}, piece)), h('input', { type: 'number', min: '0', max: '60', value: String(before), 'aria-label': `${piece}: days before`, class: 'days' }), h('span', { class: 'meta' }, 'days before')))));
    actionsBox.hidden = false;
    actionsBox.replaceChildren(h('button', { type: 'button', class: 'primary', onclick: () => {
      const date = withDate ? dateBox.value : r.date, name = (withDate ? fieldsBox.querySelector('[name=planName]').value.trim() : '') || r.title;
      if (!date) return toast('Pick the date first.');
      const made = [...fieldsBox.querySelectorAll('li')].filter(li => li.querySelector('[name=plan]').checked).map(li => {
        const piece = li.querySelector('[name=plan]').value, before = Math.max(0, Math.min(60, Number(li.querySelector('.days').value) || 0));
        return fresh('deliverable', { title: `${name}: ${piece.toLowerCase()}`, piece, show: r.show, due: addDays(date, -before) });
      });
      if (!made.length) return toast('Tick at least one piece.');
      save(...made); sheet.close('cancel'); tab = 'deliverables'; render();
      const behind = made.filter(m => m.due < today()).length;
      toast(`${made.length} ${made.length === 1 ? 'piece' : 'pieces'} planned${behind ? `. ${behind} ${behind === 1 ? 'is' : 'are'} already past due, so move ${behind === 1 ? 'its date' : 'their dates'}` : ''}`, () => { removeWork(...made.map(m => m.id)); render(); }, 10000);
    } }, 'Add these pieces'));
    document.querySelector('#work-done').hidden = true;
    document.querySelector('#work-delete').hidden = true;
    document.querySelector('#work-heading').textContent = withDate ? `Add ${r.show}'s usual pieces` : 'Plan back from release';
  }
  function kitText(s) {
    return [s.name, s.platform && `Plays on: ${s.platform}`, s.episodes && `Episodes: ${s.episodes}`, s.launch && `Launch: ${dayText(s.launch)}`, s.colours.length && `Colours: ${s.colours.join(', ')}`,
      s.fonts && `Fonts: ${s.fonts}`, s.logo && `Logo and packaging: ${s.logo}`, s.rules && `Do's and don'ts:\n${s.rules}`].filter(Boolean).join('\n');
  }
  // A repeating piece makes its next one when it is delivered: the next date, the next episode number, a fresh checklist.
  function repeatAfter(d, quiet) {
    if (!d.repeat || d.repeat === 'none') return null;
    const from = d.due && d.due >= today() ? d.due : today(), due = addDays(from, d.repeat === 'daily' ? 1 : 7);
    if (all('deliverable').some(x => x.id !== d.id && x.repeatOf === d.id)) return null; // already made
    const next = { ...fresh('deliverable'), title: nextTitle(d.title), show: d.show, piece: d.piece, owner: d.owner, due, repeat: d.repeat, length: d.length, formats: [...(d.formats || [])], refs: d.refs,
      steps: (d.steps || []).map(s => ({ id: uid(), text: s.text, done: false })), repeatOf: d.id };
    save(next);
    if (!quiet) toast(`Next one added: ${next.title}, ${dayText(next.due)}`);
    return next;
  }
  function callSheet(s) {
    const crew = s.crew.map(personName).filter(Boolean);
    return [`CALL SHEET: ${s.title}`, s.show && `Show: ${s.show}`, s.date && `Date: ${longDay(s.date)}`, s.call && `Call time: ${s.call}`, s.wrap && `Wrap: ${s.wrap}`, s.place && `Location: ${s.place}`,
      (crew.length || s.others) && `Team: ${[...crew, s.others].filter(Boolean).join(', ')}`, s.steps.length && `Bring and check:\n${s.steps.map(x => `- ${x.text}`).join('\n')}`, s.notes && `Notes:\n${s.notes}`].filter(Boolean).join('\n');
  }
  function toCalendar(events) {
    if (!events.length) return toast('Give it a date first.');
    const text = calendarFile(events), file = type => new File([text], 'daily-room-event.ics', { type });
    share([file('text/calendar'), file('text/plain')], 'Calendar').then(ok => ok && toast('Handed over. Check that it is in Calendar.'));
  }
  // An answer on an approval updates the piece it came from: Approved moves it on, Changes asked adds the feedback to its version.
  function syncApproval(a, before) {
    const piece = a.ref && data.work.get(a.ref);
    if (!piece || a.verdict === 'waiting' || (before && before.verdict === a.verdict && before.notes === a.notes)) return;
    const next = { ...piece, feedback: [...(piece.feedback || [])] };
    if (a.verdict === 'approved' && piece.status !== 'delivered') next.status = 'approved';
    if (a.verdict === 'changes' || a.verdict === 'rejected') next.status = 'changes';
    if (a.notes.trim() && !next.feedback.some(x => x.text === a.notes.trim() && x.v === (a.v || 1))) next.feedback.push({ v: a.v || 1, text: a.notes.trim().slice(0, 1000), from: a.to, day: a.decided || today() });
    save(next);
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
    const facts = [d.piece, d.version > 1 && `v${d.version}`, personName(d.owner) || 'No owner', !show && d.show, d.due && `${late(d) ? 'Was due' : 'Due'} ${dayText(d.due)}`, STATUS_NAMES[d.status], isOpen(d) && doneSteps(d), d.spent > 0 && hours(d.spent), timer()?.id === d.id && 'Timing now'].filter(Boolean).join(' · ');
    const tick = h('button', { class: 'tick', 'aria-label': `${isOpen(d) ? 'Mark delivered' : 'Mark not delivered'}: ${d.title}`, onclick: () => {
      const before = d;
      if (!isOpen(d)) { save({ ...d, status: 'approved', done: null }); return render(); }
      const done = { ...d, status: 'delivered', done: Date.now() };
      save(done);
      const next = repeatAfter(done, true);
      render();
      toast(next ? `Delivered. Next: ${next.title}, ${dayText(next.due)}` : 'Delivered', () => { save(before); if (next) removeWork(next.id); render(); }, next ? 8000 : 6000);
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
      // A strip of the next 7 days. Tapping a day shows only that day's pieces.
      const strip = h('div', { class: 'week', role: 'group', 'aria-label': 'Next 7 days' }, [0, 1, 2, 3, 4, 5, 6].map(i => {
        const date = addDays(t, i), n = open_.filter(d => d.due === date).length + (i === 0 ? open_.filter(late).length : 0);
        return h('button', { type: 'button', 'aria-pressed': String(day === date), class: n ? 'busy' : '', 'aria-label': `${dayText(date)}: ${n} due`, onclick: () => { day = day === date ? '' : date; render(); } },
          h('span', {}, i === 0 ? 'Today' : toDate(date).toLocaleDateString(undefined, { weekday: 'short' })), h('b', {}, String(n)));
      }));
      if (day && day < t) day = '';
      const picked = day && open_.filter(d => d.due === day || (day === t && late(d)));
      return [quick('New piece, like: Meal teaser for Naresh by Friday', 'New deliverable. Leave empty for the full form.', line => {
        if (!line) return open('deliverable');
        const found = readDeliverable(line, { people: people(), shows: shows() });
        const item = fresh('deliverable', { ...found, show: found.show || show });
        save(item);
        render();
        toast(`Added: ${item.title}${item.owner ? ` for ${personName(item.owner)}` : ''}${item.due ? `, ${dayText(item.due)}` : ''}`, () => { removeWork(item.id); render(); });
      }),
      !list.length && h('p', { class: 'empty' }, 'Track every piece here: who has it, when it is due, where it stands, and whether the fonts, project files and supers were handed over.'),
      open_.length > 0 && strip,
      picked ? [...section(dayText(day), picked.map(deliverableRow)), !picked.length && h('p', { class: 'empty' }, 'Nothing due that day.'), h('div', { class: 'bar' }, h('button', { onclick: () => { day = ''; render(); } }, 'Show all'))] : [
      section('Overdue', open_.filter(late).map(deliverableRow), 'late'),
      section('Due this week', open_.filter(d => d.due && d.due >= t && d.due <= week).map(deliverableRow)),
      section('Later', open_.filter(d => d.due > week).map(deliverableRow)),
      section('No date', open_.filter(d => !d.due).map(deliverableRow)),
      done.length && h('details', {}, h('summary', {}, `Delivered (${done.length})`), h('ul', { class: 'list' }, done.slice(0, 100).map(deliverableRow)))],
      list.length > 0 && h('div', { class: 'bar foot' }, h('button', { onclick: () => exportCsv([...open_, ...done]) }, 'Export as spreadsheet'))];
    },
    shows() {
      const kits = all('show').sort((a, b) => a.name.localeCompare(b.name)), loose = shows().filter(n => !kitOf(n));
      const kitRow = s => {
        const open_ = all('deliverable').filter(d => d.show === s.name && isOpen(d)), lateN = open_.filter(late).length, sw = h('span', { class: 'swatches small', 'aria-hidden': 'true' });
        s.colours.forEach(c => { const x = h('span', { class: 'swatch' }); x.style.background = c; sw.append(x); });
        return h('li', {}, h('button', { class: 'open pad', onclick: () => open('show', null, s) }, h('span', {}, s.name),
          h('span', { class: 'meta' }, [s.platform, s.launch && (s.launch >= today() ? `launches ${until(s.launch)}` : `launched ${dayText(s.launch)}`), `${open_.length} open`, lateN && `${lateN} late`].filter(Boolean).join(' · ')), sw),
        h('button', { class: 'side', 'aria-label': `Copy the ${s.name} kit`, onclick: () => copy(kitText(s), 'Kit copied. Paste it to your designer or editor.') }, 'Copy kit'));
      };
      return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => open('show') }, 'New show kit')),
        !kits.length && h('p', { class: 'empty' }, "Keep each show's colours, fonts, logo files and do's and don'ts in one place, ready to copy for whoever is designing."),
        kits.length ? h('ul', { class: 'list' }, kits.map(kitRow)) : null,
        loose.length > 0 && h('div', { class: 'banner' }, h('p', {}, `No kit yet for: ${loose.join(', ')}.`), h('div', { class: 'bar' }, loose.slice(0, 4).map(n => h('button', { onclick: () => open('show', { name: n, show: n }) }, `Make ${n} kit`))))];
    },
    // One screen with what needs you, each tile opening its part.
    overview() {
      const t = today(), week = addDays(t, 7), dels = all('deliverable').filter(inShow).filter(isOpen);
      const lateN = dels.filter(late).length, soon = dels.filter(d => d.due && d.due >= t && d.due <= week).length, noOwner = dels.filter(d => !d.owner).length;
      const waiting = all('approval').filter(inShow).filter(a => a.verdict === 'waiting'), oldest = waiting.reduce((n, a) => Math.max(n, a.sent ? daysBetween(a.sent, t) : 0), 0);
      const files = all('transfer').filter(inShow).filter(x => !x.confirmed).length;
      const rel = all('release').filter(inShow).filter(r => r.date >= t).sort((a, b) => a.date.localeCompare(b.date))[0];
      const shoot = all('shoot').filter(inShow).filter(s => s.date >= t).sort((a, b) => a.date.localeCompare(b.date))[0];
      const team = people().map(p => [p, all('deliverable').filter(d => d.owner === p.id && isOpen(d)).length]).sort((a, b) => b[1] - a[1]);
      const stars = all('idea').filter(inShow).filter(i => i.star).length;
      const tile = (number, label, to, warn) => h('button', { class: `tile${warn ? ' warn' : ''}`, onclick: () => { tab = to; render(); } }, h('b', {}, String(number)), h('span', {}, label));
      const line = (label, text, to) => text && h('li', {}, h('button', { class: 'open pad', onclick: () => { tab = to; render(); } }, h('span', {}, text), h('span', { class: 'meta' }, label)));
      const empty = !data.work.size;
      return [empty && h('div', { class: 'card' }, h('h2', {}, 'Start here'), h('ol', {},
          h('li', {}, 'Add your team in Team, one person a line.'), h('li', {}, 'Make a show kit for each show you run.'),
          h('li', {}, 'Type pieces into Deliverables, like "Meal teaser for Naresh by Friday".')), h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => { tab = 'team'; render(); } }, 'Add your team'))),
        !empty && h('div', { class: 'tiles' }, tile(lateN, lateN === 1 ? 'piece late' : 'pieces late', 'deliverables', lateN > 0), tile(soon, 'due this week', 'deliverables'),
          tile(waiting.length, oldest >= 2 ? `waiting for approval, oldest ${oldest} days` : 'waiting for approval', 'approvals', oldest >= 2),
          tile(files, files === 1 ? 'file handover to confirm' : 'file handovers to confirm', 'transfers', files > 0)),
        !empty && h('ul', { class: 'list' }, [line('Next release', rel && `${rel.title}, ${dayText(rel.date)} (${until(rel.date)})`, 'releases'),
          line('Next shoot', shoot && `${shoot.title}, ${dayText(shoot.date)}${shoot.call ? `, call ${shoot.call}` : ''}`, 'shoots'),
          line('Busiest on the team', team[0]?.[1] > 0 && `${team[0][0].name}: ${team[0][1]} open${team[1] ? `. Least: ${team[team.length - 1][0].name}, ${team[team.length - 1][1]}` : ''}`, 'team'),
          line('Nobody on it', noOwner > 0 && `${noOwner} open ${noOwner === 1 ? 'piece has' : 'pieces have'} no owner`, 'deliverables'),
          line('Starred ideas', stars > 0 && `${stars} starred ${stars === 1 ? 'idea' : 'ideas'} waiting to become pieces`, 'ideas')].filter(Boolean))];
    },
    shoots() {
      const list = all('shoot').filter(inShow).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999')), t = today();
      const next = list.filter(s => !s.date || s.date >= t), past = list.filter(s => s.date && s.date < t).reverse();
      const sRow = s => row(s.title, [s.date ? `${dayText(s.date)}${s.call ? `, call ${s.call}` : ''} (${until(s.date)})` : 'No date yet', s.place, !show && s.show,
        s.steps.length && `${s.steps.filter(x => x.done).length}/${s.steps.length} ready`].filter(Boolean).join(' · '), () => open('shoot', null, s), { cls: s.date === t ? 'today' : '' });
      return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => open('shoot') }, 'Plan a shoot')),
        !list.length && h('p', { class: 'empty' }, 'Plan each shoot: call time, location, who is on it and a checklist for gear, props and permissions. Copy the call sheet for your crew group.'),
        section('Coming up', next.map(sRow)), past.length && h('details', {}, h('summary', {}, `Done (${past.length})`), h('ul', { class: 'list' }, past.slice(0, 60).map(sRow)))];
    },
    contacts() {
      const list = all('contact').filter(c => !show || !c.show || c.show === show).sort((a, b) => a.name.localeCompare(b.name));
      const cRow = c => h('li', {}, h('button', { class: 'open pad', onclick: () => open('contact', null, c) }, h('span', {}, c.name),
        h('span', { class: 'meta' }, [c.role, c.company, !show && c.show].filter(Boolean).join(' · '))),
      h('div', { class: 'answers' }, c.phone && h('a', { class: 'button', href: `tel:${c.phone.replace(/[^\d+]/g, '')}`, 'aria-label': `Call ${c.name}` }, 'Call'),
        c.email && /^[^\s@]+@[^\s@]+$/.test(c.email) && h('a', { class: 'button', href: `mailto:${c.email}`, 'aria-label': `Mail ${c.name}` }, 'Mail')));
      return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => open('contact') }, 'New contact')),
        !list.length && h('p', { class: 'empty' }, 'Keep channel people, agencies, vendors and freelancers here, by show. Call and Mail open your phone apps.'),
        list.length ? h('ul', { class: 'list' }, list.map(cRow)) : null];
    },
    // Records of what each show's promos cost against its budget. Nothing here pays anyone.
    money() {
      const costs = all('expense').filter(inShow), kits = all('show').filter(k => !show || k.name === show);
      const names = [...new Set([...kits.map(k => k.name), ...costs.map(c => c.show || '')])].sort((a, b) => (a || '~').localeCompare(b || '~'));
      const fmt = (n, cur = '₹') => `${cur}${Math.round(n).toLocaleString('en-IN')}`;
      const block = name => {
        const kit = kitOf(name), cur = kit?.currency || '₹', mine = costs.filter(c => (c.show || '') === name).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        const paid = mine.filter(c => c.status === 'paid').reduce((n, c) => n + c.amount, 0), agreed = mine.filter(c => c.status === 'committed').reduce((n, c) => n + c.amount, 0), est = mine.filter(c => c.status === 'estimate').reduce((n, c) => n + c.amount, 0);
        const budget = kit?.budget || 0, left = budget - paid - agreed, bar = h('span', { class: 'load money', 'aria-hidden': 'true' }, h('i'));
        if (budget) { bar.firstChild.style.width = `${Math.min(100, Math.round(((paid + agreed) / budget) * 100))}%`; if (left < 0) bar.classList.add('over'); }
        return [h('h2', {}, name || 'No show', h('span', {}, budget ? `${fmt(Math.abs(left), cur)} ${left < 0 ? 'over' : 'left'} of ${fmt(budget, cur)}` : 'No budget set')), budget ? bar : null,
          h('p', { class: 'meta' }, `Paid ${fmt(paid, cur)} · Agreed ${fmt(agreed, cur)} · Estimates ${fmt(est, cur)}`),
          mine.length ? h('ul', { class: 'list' }, mine.slice(0, 60).map(c => row(`${c.what}`, [fmt(c.amount, cur), MONEY_NAMES[c.status], c.to, c.date && dayText(c.date)].filter(Boolean).join(' · '), () => open('expense', null, c)))) : null];
      };
      return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => open('expense') }, 'Add a cost')),
        !names.length && h('p', { class: 'empty' }, "Set a promo budget in each show kit, then add costs like music licences, freelancers and stock footage. You see what is paid, agreed and left. It only keeps records; nothing here pays anyone."),
        ...names.flatMap(block)];
    },
    transfers() {
      const list = all('transfer').filter(inShow).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created - a.created);
      const pending = list.filter(x => !x.confirmed), settled = list.filter(x => x.confirmed);
      const tRow = x => {
        const stale = !x.confirmed && x.date && daysBetween(x.date, today()) >= 1;
        return h('li', { class: stale ? 'stale' : '' }, h('button', { class: 'open pad', onclick: () => open('transfer', null, x) }, h('span', {}, x.what),
          h('span', { class: 'meta' }, [{ sent: x.who ? `Sent to ${x.who}` : 'Sent', received: x.who ? `From ${x.who}` : 'Received', asked: x.who ? `Asked ${x.who}` : 'Asked for' }[x.direction],
            x.via, x.date && ago(x.date), !show && x.show, x.confirmed && 'Confirmed'].filter(Boolean).join(' · '))),
        !x.confirmed && h('button', { class: 'side', 'aria-label': `Confirm: ${x.what}`, onclick: () => { save({ ...x, confirmed: true }); render(); toast('Confirmed', () => { save(x); render(); }); } }, 'Confirm'));
      };
      return [h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => open('transfer') }, 'Log a file handover')),
        !list.length && h('p', { class: 'empty' }, 'Log every export, PSD, font pack or supers file that goes out or comes in. Anything not confirmed after a day is marked, so nothing is lost between WeTransfer, Drive and WhatsApp.'),
        section('Waiting to be confirmed', pending.map(tRow)), section('Confirmed', settled.slice(0, 80).map(tRow))];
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
      const answer = (a, verdict) => {
        if (verdict === 'changes') return open('approval', null, { ...a, verdict: 'changes', decided: today() }); // so the feedback can be written down
        const before = a, piece = a.ref && data.work.get(a.ref);
        save({ ...a, verdict, decided: today() }); syncApproval({ ...a, verdict }, a); render();
        toast(VERDICT_NAMES[verdict], () => { save(before); if (piece) save(piece); render(); });
      };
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
    const t = today(), week = addDays(t, 7), weekAgo = addDays(t, -7), lines = [`Status, ${longDay(t)}${show ? ` · ${show}` : ''}`];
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
    const timed = weekHours().filter(([s]) => !show || s === show);
    if (timed.length) lines.push('', `Time logged, last 7 days: ${timed.map(([s, m]) => `${s} ${hours(m)}`).join(', ')}`);
    return lines.length > 1 ? lines.join('\n') : '';
  }

  // One line on how the last 7 days went.
  function weekLine() {
    const from = addDays(today(), -6), dels = all('deliverable').filter(inShow);
    const delivered = dels.filter(d => d.done && ymd(new Date(d.done)) >= from).length, lateN = dels.filter(late).length;
    const mins = weekHours().filter(([s]) => !show || s === show).reduce((n, [, m]) => n + m, 0);
    if (!delivered && !lateN && !mins) return null;
    return h('p', { class: 'meta week-line' }, ['Last 7 days:', delivered > 0 && `${delivered} delivered`, lateN && `${lateN} late now`, mins && `${hours(mins)} timed`].filter(Boolean).join(' '));
  }
  function page() {
    if (!restored) { restored = true; const v = meta('workView'); if (v && TABS.some(([k]) => k === v.tab)) { tab = v.tab; show = v.show || ''; } }
    const was = meta('workView');
    if (was?.tab !== tab || (was?.show || '') !== show) setMeta('workView', { tab, show }); // reopens where you left it
    const s = shows();
    if (show && !s.includes(show)) show = '';
    return [h('div', { class: 'top' }, h('h1', {}, 'Work'), h('button', { onclick: () => { const text = summary(); text ? copy(text, 'Status copied. Paste it in a message or mail.') : toast('Nothing to report yet.'); } }, 'Copy status')),
      s.length > 0 && h('div', { class: 'chips shows', role: 'group', 'aria-label': 'Show' }, chip('All shows', !show, () => { show = ''; render(); }), s.map(x => chip(x, show === x, () => { show = show === x ? '' : x; render(); }))),
      timerBar(), weekLine(),
      h('div', { class: 'tabs', role: 'group', 'aria-label': 'Part' }, TABS.map(([key, label]) => {
        const n = key === 'deliverables' ? all('deliverable').filter(inShow).filter(late).length : key === 'approvals' ? all('approval').filter(inShow).filter(a => a.verdict === 'waiting').length : key === 'transfers' ? all('transfer').filter(inShow).filter(x => !x.confirmed).length : 0;
        return chip(label, tab === key, () => { tab = key; render(); }, { class: 'tab', 'aria-label': n ? `${label}, ${n} need attention` : label }, n);
      })),
      ...PAGES[tab]().flat(4)];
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
  // The end-of-day report: what moved today, in plain text to send yourself or your boss.
  function dayReport() {
    const t = today(), on = stampValue => stampValue && ymd(new Date(stampValue)) === t, dels = all('deliverable');
    const delivered = dels.filter(d => on(d.done)), moving = dels.filter(d => isOpen(d) && (d.log || []).some(l => l.day === t));
    const sent = all('approval').filter(a => a.sent === t), answered = all('approval').filter(a => a.decided === t && a.verdict !== 'waiting');
    const files = all('transfer').filter(x => x.date === t), mins = dels.reduce((n, d) => n + (d.log || []).filter(l => l.day === t).reduce((m, l) => m + l.min, 0), 0);
    const f = focusState(), lines = [`Today, ${longDay(t)}`];
    delivered.forEach(d => lines.push(`Delivered: ${d.title}${d.show ? ` (${d.show})` : ''}`));
    moving.filter(d => !delivered.includes(d)).forEach(d => lines.push(`Worked on: ${d.title}, ${STATUS_NAMES[d.status].toLowerCase()}`));
    sent.forEach(a => lines.push(`Sent for approval: ${a.what}${a.to ? ` to ${a.to}` : ''}`));
    answered.forEach(a => lines.push(`${VERDICT_NAMES[a.verdict]}: ${a.what}`));
    files.forEach(x => lines.push(`${{ sent: 'Files sent', received: 'Files received', asked: 'Files asked for' }[x.direction]}: ${x.what}${x.who ? ` (${x.who})` : ''}`));
    if (f.items.length) lines.push(`Top 3: ${f.items.filter(i => i.done).length} of ${f.items.length} done`);
    if (mins) lines.push(`Time logged: ${hours(mins)}`);
    const tomorrow = dels.filter(d => isOpen(d) && d.due === addDays(t, 1));
    if (tomorrow.length) lines.push('', 'Due tomorrow:', ...tomorrow.map(d => `- ${d.title}${d.owner ? ` (${personName(d.owner)})` : ''}`));
    return lines.length > 1 ? lines.join('\n') : '';
  }
  function todayParts() {
    const t = today(), dels = all('deliverable').filter(isOpen), due = dels.filter(d => d.due && d.due <= t).sort(byDue);
    const rel = all('release').filter(r => r.date >= t && r.date <= addDays(t, 2)).sort((a, b) => a.date.localeCompare(b.date));
    const waiting = all('approval').filter(a => a.verdict === 'waiting' && a.sent && daysBetween(a.sent, t) >= 2);
    const shootsSoon = all('shoot').filter(s => s.date === t || s.date === addDays(t, 1));
    const unsure = all('transfer').filter(x => !x.confirmed && x.date && daysBetween(x.date, t) >= 1);
    const goTo = to => () => { tab = to; show = ''; go('work'); };
    const report = new Date().getHours() >= 17 && dayReport();
    return [timerBar(), report && h('div', { class: 'card wrap' }, h('h2', {}, 'Wrap up the day'), h('p', { class: 'meta text' }, report.split('\n').slice(1, 6).join('\n')),
      h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: () => copy(report, "Today's report copied. Paste it where you need it.") }, "Copy today's report"))),
    ...section('Pieces due', due.map(deliverableRow), due.some(late) ? 'late' : ''),
      rel.length && h('div', { class: 'banner' }, h('p', {}, rel.map(r => `${r.title} goes out ${until(r.date)}${r.platform ? ` on ${r.platform}` : ''}.`).join(' ')),
        h('div', { class: 'bar' }, h('button', { onclick: goTo('releases') }, 'See releases'))),
      waiting.length && h('div', { class: 'banner' }, h('p', {}, `${waiting.length} ${waiting.length === 1 ? 'approval has' : 'approvals have'} waited 2 days or more.`),
        h('div', { class: 'bar' }, h('button', { onclick: goTo('approvals') }, 'See approvals'))),
      ...shootsSoon.map(s => h('div', { class: 'banner' }, h('p', {}, `Shoot ${s.date === t ? 'today' : 'tomorrow'}: ${s.title}${s.call ? `, call ${s.call}` : ''}${s.place ? ` at ${s.place}` : ''}. ${s.steps.filter(x => !x.done).length ? `${s.steps.filter(x => !x.done).length} checklist items left.` : 'Checklist done.'}`),
        h('div', { class: 'bar' }, h('button', { onclick: () => open('shoot', null, s) }, 'Open the shoot')))),
      unsure.length && h('div', { class: 'banner' }, h('p', {}, `${unsure.length} file ${unsure.length === 1 ? 'handover is' : 'handovers are'} not confirmed yet.`),
        h('div', { class: 'bar' }, h('button', { onclick: goTo('transfers') }, 'See files')))];
  }
  // For search: deliverables, ideas, meetings and snippets that match every word.
  function find(words) {
    const has = s => words.every(w => s.toLowerCase().includes(w));
    const hits = [...data.work.values()].filter(w => has([w.title, w.text, w.name, w.role, w.what, w.notes, w.show, w.files, w.who, w.via, w.where, w.refs, w.company, w.email, w.phone, w.to, (w.tags || []).join(' ')].filter(Boolean).join(' ')));
    const label = { deliverable: 'Deliverable', person: 'Team', release: 'Release', approval: 'Approval', idea: 'Idea', meeting: 'Meeting', snippet: 'Snippet', transfer: 'File handover', show: 'Show kit', shoot: 'Shoot', contact: 'Contact', expense: 'Cost' };
    return hits.slice(0, 50).map(w => row(w.title || w.name || w.what || w.text.slice(0, 80), [label[w.kind], w.show].filter(Boolean).join(' · '), () => open(w.kind, null, w)));
  }
  return { page, focusCard, todayParts, find, summary, open };
}
