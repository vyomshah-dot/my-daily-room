// Finds tasks, dates and times in a note. Plain English, Hinglish and Hindi rules, no internet. The person confirms every result.
import { addDays, hm, nextDue, toDate, ymd } from './logic.js';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const DAY = `(?:${DAYS.join('|')})`;
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NUMBER = `(\\d{1,3}|an?|${WORDS.slice(1).join('|')})`;
const HOUR = `(1[0-2]|0?[1-9]|${WORDS.slice(1).join('|')})`;
const BEFORE_DATE = '(?:\\b(?:due|on|by|before|for|from|until|till|this|coming|next|the)\\s+)*';
const BEFORE_TIME = '(?:\\b(?:at|by|before|around|about|from|until|till)\\s+)*';
const rule = (source, read) => [new RegExp(source, 'i'), read];
// Hindi and Hinglish words. Devanagari letters are not "word" letters to the browser, so a word edge is a space,
// a mark or the end. (A lookbehind would stop the app opening before iOS 16.4.)
const HI = words => `(?:^|[\\s,.;:!?(।])(?:${words})(?:\\s+(?:ko|को))?(?=$|[\\s,.;:!?)।])`;
const HI_DAYS = [['ravivar|raviwar|itwar|itvar|रविवार|इतवार', 0], ['somvar|somwar|सोमवार', 1], ['mangalvar|mangalwar|मंगलवार', 2], ['budhvar|budhwar|बुधवार', 3],
  ['guruvar|guruwar|brihaspativar|गुरुवार|बृहस्पतिवार', 4], ['shukravar|shukrawar|शुक्रवार', 5], ['shanivar|shaniwar|शनिवार', 6]];
const HI_DAY = HI_DAYS.map(([w]) => w).join('|');
const hiDayNumber = word => HI_DAYS.find(([w]) => new RegExp(`^(?:${w})$`, 'i').test(word))[1];
const H12 = '(1[0-2]|0?[1-9])';
const BAJE = '(?:\\s*(?:baje|bje|बजे))';

const number = word => (/^an?$/i.test(word) ? 1 : WORDS.indexOf(word.toLowerCase()) > 0 ? WORDS.indexOf(word.toLowerCase()) : Number(word));
const pad = n => String(n).padStart(2, '0');

function realDay(y, m, d) {
  const date = new Date(y, m, d);
  return date.getMonth() === m && date.getDate() === d ? ymd(date) : null;
}
// Without a year, use the next time that date comes round.
function dayInMonth(d, month, year, now) {
  const m = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
  if (year) return realDay(Number(year), m, Number(d));
  const date = realDay(now.getFullYear(), m, Number(d));
  return date && date >= ymd(now) ? date : realDay(now.getFullYear() + 1, m, Number(d));
}
const comingDay = (day, today) => addDays(today, (day - toDate(today).getDay() + 7) % 7 || 7);

const DATE_RULES = [
  rule(`${BEFORE_DATE}\\b(\\d{4})-(\\d\\d)-(\\d\\d)\\b`, ([, y, m, d]) => ({ date: realDay(+y, m - 1, +d) })),
  // Day first, as in India. A year is needed, so "24/7" is not read as a date.
  rule(`${BEFORE_DATE}\\b(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4}|\\d\\d)\\b`, ([, d, m, y]) => ({ date: realDay(y.length === 2 ? 2000 + +y : +y, m - 1, +d) })),
  rule(`${BEFORE_DATE}(?:\\b${DAY}\\s+(?:the\\s+)?)?\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b(?:\\s+(20\\d\\d)\\b)?`, ([, d, m, y], now) => ({ date: dayInMonth(d, m, y, now) })),
  rule(`${BEFORE_DATE}(?:\\b${DAY}\\s+)?\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s+(20\\d\\d)\\b)?`, ([, m, d, y], now) => ({ date: dayInMonth(d, m, y, now) })),
  rule(HI('parso|parson|parsoon|परसों|परसो'), (_, now) => ({ date: addDays(ymd(now), 2) })),
  rule(HI('kal|कल'), (_, now) => ({ date: addDays(ymd(now), 1) })), // in a task, "kal" looks ahead
  rule(HI('aaj|आज'), (_, now) => ({ date: ymd(now) })),
  rule(HI('agle hafte|agle week|next hafte|अगले हफ्ते|अगले हफ़्ते'), (_, now) => ({ date: comingDay(1, ymd(now)) })),
  rule(HI(`(?:agle\\s+|अगले\\s+)?(${HI_DAY})`), ([, d], now) => ({ date: comingDay(hiDayNumber(d), ymd(now)) })),
  rule(HI('(\\d{1,2})\\s*(?:tarikh|tareekh|tarik|तारीख)'), ([, d], now) => {
    for (let i = 0; i < 3; i++) {
      const first = new Date(now.getFullYear(), now.getMonth() + i, 1), date = realDay(first.getFullYear(), first.getMonth(), +d);
      if (date && date >= ymd(now)) return { date };
    }
    return null;
  }),
  rule(`${BEFORE_DATE}\\bday after tomorrow\\b`, (_, now) => ({ date: addDays(ymd(now), 2) })),
  rule(`${BEFORE_DATE}\\b(?:tomorrow|tmrw)(?:['’]s)?\\b`, (_, now) => ({ date: addDays(ymd(now), 1) })),
  rule(`${BEFORE_DATE}\\b(today|tonight)(?:['’]s)?\\b`, ([, w], now) => ({ date: ymd(now), part: /tonight/i.test(w) ? 'night' : '' })),
  rule('\\bthis (morning|afternoon|evening)\\b', ([, part], now) => ({ date: ymd(now), part })),
  rule(`\\b(?:in|after|within)\\s+(half an|${NUMBER})\\s+(minute|hour|day|week|month)s?\\b`, ([, all, n, unit], now) => {
    const count = /^half/i.test(all) ? 0.5 : number(n), u = unit.toLowerCase();
    if (u === 'minute' || u === 'hour') { const at = new Date(now.getTime() + count * (u === 'hour' ? 36e5 : 6e4)); return { date: ymd(at), time: hm(at) }; }
    if (count < 1) return null;
    if (u !== 'month') return { date: addDays(ymd(now), count * (u === 'week' ? 7 : 1)) };
    const last = new Date(now.getFullYear(), now.getMonth() + count + 1, 0).getDate();
    return { date: ymd(new Date(now.getFullYear(), now.getMonth() + count, Math.min(now.getDate(), last))) };
  }),
  rule(`${BEFORE_DATE}\\bend of (?:the |this )?month\\b`, (_, now) => ({ date: ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0)) })),
  rule('(?:\\b(?:by|before|due)\\s+)*\\bnext week\\b', (_, now) => ({ date: comingDay(1, ymd(now)) })),
  rule(`${BEFORE_DATE}\\bweekend\\b`, (_, now) => ({ date: comingDay(6, ymd(now)) })),
  rule(`${BEFORE_DATE}\\b(${DAY})(?:['’]s)?\\b`, ([, d], now) => ({ date: comingDay(DAYS.indexOf(d.toLowerCase()), ymd(now)) })),
  rule('(?:\\b(?:due|on|by|before)\\s+)*\\bthe (\\d{1,2})(?:st|nd|rd|th)\\b', ([, d], now) => {
    for (let i = 0; i < 3; i++) {
      const first = new Date(now.getFullYear(), now.getMonth() + i, 1), date = realDay(first.getFullYear(), first.getMonth(), +d);
      if (date && date >= ymd(now)) return { date };
    }
    return null;
  }),
];

const clock = (h, m = 0) => `${pad(h)}:${pad(m)}`;
// "at 5" with no am or pm: use the part of the day if one was said, otherwise 8 to 11 is morning and the rest afternoon.
function guessHour(h, part) {
  h = number(h) % 12;
  if (part) return part === 'morning' ? h : h + 12;
  return h >= 8 ? h : h + 12;
}
const TIME_RULES = [
  rule(`(?:^|[\\s,(])(?:sade|saade|saadhe|sadhe|साढ़े|साढे)\\s*${H12}${BAJE}?(?=$|[\\s,.;:!?)।])`, ([, h], part) => clock(guessHour(h, part), 30)),
  rule(`(?:^|[\\s,(])(?:sava|savva|sawa|सवा)\\s*${H12}${BAJE}?(?=$|[\\s,.;:!?)।])`, ([, h], part) => clock(guessHour(h, part), 15)),
  rule(`(?:^|[\\s,(])(?:paune|pone|पौने)\\s*${H12}${BAJE}?(?=$|[\\s,.;:!?)।])`, ([, h], part) => clock((guessHour(h, part) + 23) % 24, 45)),
  rule(`\\b${H12}(?:[:.]([0-5]\\d))?${BAJE}(?=$|[\\s,.;:!?)।])`, ([, h, m], part) => clock(guessHour(h, part), m || 0)),
  rule(`${BEFORE_TIME}\\b${HOUR}(?:[:.]([0-5]\\d))?\\s*([ap])m\\b`, ([, h, m, ap]) => clock(number(h) % 12 + (/p/i.test(ap) ? 12 : 0), m)),
  rule(`${BEFORE_TIME}\\bhalf past ${HOUR}\\b`, ([, h], part) => clock(guessHour(h, part), 30)),
  rule(`${BEFORE_TIME}\\bquarter past ${HOUR}\\b`, ([, h], part) => clock(guessHour(h, part), 15)),
  rule(`${BEFORE_TIME}\\bquarter to ${HOUR}\\b`, ([, h], part) => clock((guessHour(h, part) + 23) % 24, 45)),
  rule(`${BEFORE_TIME}\\b([01]?\\d|2[0-3]):([0-5]\\d)\\b`, ([, h, m], part) => clock(h.length === 1 || (part && +h <= 12 && +h > 0) ? guessHour(h, part) : +h, m)),
  rule(`${BEFORE_TIME}\\b${HOUR} o['’]?clock\\b`, ([, h], part) => clock(guessHour(h, part))),
  rule(`\\b(?:at|by|around) ${HOUR}\\b(?![:./%]\\d|%)`, ([, h], part) => clock(guessHour(h, part))),
  rule(`${BEFORE_TIME}\\b(?:noon|midday)\\b`, () => '12:00'),
];
const PART = /(?:\b(?:in the|at)\s+)?\b(morning|afternoon|evening|night)\b|(?:^|[\s,.;:!?(।])(subah|subha|dopahar|dopehar|shaam|sham|raat|सुबह|दोपहर|शाम|रात)(?:\s+(?:ko|mein|me|में|को))?(?=$|[\s,.;:!?)।])/i;
const HI_PARTS = { subah: 'morning', subha: 'morning', 'सुबह': 'morning', dopahar: 'afternoon', dopehar: 'afternoon', 'दोपहर': 'afternoon', shaam: 'evening', sham: 'evening', 'शाम': 'evening', raat: 'night', 'रात': 'night' };
const partOf = said => { const w = (said[1] || said[2]).toLowerCase(); return HI_PARTS[w] || w; };
const PART_TIMES = { morning: '09:00', afternoon: '13:00', evening: '18:00', night: '21:00' };

const REPEATS = [
  rule('\\b(?:every|each) ?day\\b', () => ({ repeat: 'daily' })),
  rule('\\b(?:every|each) weekday\\b', () => ({ repeat: 'weekdays' })),
  rule('\\b(?:every|each) week\\b', () => ({ repeat: 'weekly' })),
  rule('\\b(?:every|each) month\\b', () => ({ repeat: 'monthly' })),
  rule(`\\b(?:every|each) (?=${DAY}\\b)`, () => ({ repeat: 'weekly' })),
  rule(HI('har din|roz|rozana|roj|रोज़|रोज|रोज़ाना|हर दिन'), () => ({ repeat: 'daily' })),
  rule(HI('har hafte|har week|हर हफ्ते|हर हफ़्ते'), () => ({ repeat: 'weekly' })),
  rule(HI('har mahine|har month|हर महीने'), () => ({ repeat: 'monthly' })),
  rule(`(?:^|[\\s,(])(?:har|हर)\\s+(?=(?:${HI_DAY})(?=$|[\\s,.;:!?)।]))`, () => ({ repeat: 'weekly' })),
];

// Pulls the "when" out of some text and returns it with the words that are left.
export function findWhen(text, now = new Date()) {
  const found = { date: '', time: '', repeat: 'none', heard: [] };
  let rest = text, part = '';
  const take = (rules, ...extra) => {
    for (const [pattern, read] of rules) {
      const match = rest.match(pattern), value = match && read(match, ...extra);
      if (!value || value.date === null) continue;
      rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`;
      found.heard.push(match[0].trim());
      return value;
    }
    return null;
  };
  found.repeat = take(REPEATS)?.repeat || 'none';
  const day = take(DATE_RULES, now);
  if (day) { found.date = day.date; found.time = day.time || ''; part = day.part || ''; }
  const said = rest.match(PART);
  if (!found.time) found.time = take(TIME_RULES, part || (said ? partOf(said) : '')) || '';
  if (said && (found.date || found.time)) {
    rest = rest.replace(PART, ' ');
    found.heard.push(said[0].trim());
    part ||= partOf(said);
  }
  if (!found.time && found.date && part) found.time = PART_TIMES[part];
  return { ...found, rest };
}

const LEAD = /^(?:[\s,.:;-]+|(?:so|um+|uh+|okay|ok|also|and|then|but|please|hey|to)\b|(?:i|we)(?:['’]ve got| have got| need| have| want| must| should|['’]ll| will)(?: to)?\b|(?:need|have|got) to\b|remind me(?: to| about| that)?\b|reminder(?: to| for)?\b|(?:don['’]?t|do not) forget(?: to| about)?\b|remember to\b|(?:it|that|this)(?:['’]s| is)\b|(?:the )?(?:deadline|due date|last date) is\b|(?:is )?due\b)\s*/i;
const TAIL = /(?:[\s,.:;-]+|,\s*(?:it|that|this)|\s(?:and|then|also|but|at|on|by|before|from|to|for|in|is|due|until|till|the|around))$/i;
export function makeTitle(text) {
  let title = text.replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1').trim(), before;
  do { before = title; title = ` ${title.replace(LEAD, '')}`.replace(TAIL, '').trim(); } while (title !== before);
  return title && title[0].toUpperCase() + title.slice(1, 300);
}

const guessType = text => (/\b(?:call|phone|ring)\b|फ़ोन|फोन|कॉल/i.test(text) ? 'call'
  : /\b(?:due|deadline|submit|last date|by|before)\b/i.test(text) ? 'deadline'
    : /\b(?:buy|pick up|collect|drop off|get groceries|kharidna|kharid|lana|le aana)\b|खरीद|लाना/i.test(text) ? 'errand'
      : /\bremind(?:er)?\b/i.test(text) ? 'reminder' : 'task');

function pieces(text) {
  const tidy = text
    .replace(/\b([ap])\.\s?m\b\.?(\s+[A-Z])?/g, (_, l, next) => `${l}m${next ? `.${next}` : ''}`) // "5 p.m." is not the end of a sentence
    .replace(new RegExp(`\\b(${DAY}),\\s+(?=(?:the\\s+)?\\d|${MONTH})`, 'gi'), '$1 ')
    .replace(/(\d(?:st|nd|rd|th)?),\s+(?=20\d\d\b)/gi, '$1 ');
  // "Dr." is not the end of a sentence, so its dot is hidden during the split. (A lookbehind would stop the app opening before iOS 16.4.)
  return tidy.replace(/\b(dr|mr|mrs|ms|st|no|vs|rs)\.(?=\s|$)/gi, '$1\0').split(/[!?;\n।]+|\.(?=\s|$)/).filter(s => s.trim())
    .map(s => s.replace(/\0/g, '.').split(/(,\s+(?:and\s+)?(?:then\s+)?|\s+and\s+(?:then\s+)?|\s+then\s+)/i));
}

// Returns one suggestion per dated thing in the note, or a single undated one when there are no dates.
export function findTasks(text, now = new Date()) {
  const groups = [];
  const look = g => { const w = findWhen(g.text, now); return { ...w, dated: !!(w.date || w.time || w.repeat !== 'none'), title: makeTitle(w.rest) }; };
  const adds = (group, w) => { const g = look(group); return (w.date && !g.date) || (w.time && !g.time) || (w.repeat !== 'none' && g.repeat === 'none'); };
  pieces(text).forEach((parts, sentence) => {
    let current = null;
    for (let i = 0; i < parts.length; i += 2) {
      const gap = i ? parts[i - 1] : '', w = look({ text: parts[i] });
      const previous = current || groups[groups.length - 1];
      if (w.dated && !w.title && previous && adds(previous, w)) { previous.text += (gap || ', ') + parts[i]; continue; } // "..., at 5 pm"
      const state = current && look(current);
      if (!current || (state.dated && state.title)) { current = { text: parts[i], sentence, gap }; groups.push(current); }
      else current.text += gap + parts[i];
    }
    // "Call Ravi tomorrow and tell him the plan": words left over at the end belong to the task before.
    const last = groups[groups.length - 1], before = groups[groups.length - 2];
    if (before && before.sentence === last.sentence && !look(last).dated) { before.text += last.gap + last.text; groups.pop(); }
  });

  const tasks = [];
  let previous = null;
  for (const group of groups) {
    const w = look(group);
    if (!w.dated) continue;
    const title = w.title || previous?.title;
    if (!title) continue;
    let date = w.date;
    if (!date) {
      const today = ymd(now);
      if (w.repeat === 'none' && previous?.sentence === group.sentence) date = previous.date; // "tomorrow call Ravi at 5 and Priya at 6"
      else date = w.time && w.time <= hm(now) ? addDays(today, 1) : today;
      if (w.repeat === 'weekdays' && [0, 6].includes(toDate(date).getDay())) date = nextDue({ date, repeat: 'weekdays' }, now);
    }
    const original = group.text.trim();
    tasks.push({ title, date, time: w.time, repeat: w.repeat, type: guessType(original), notes: original === title ? '' : original, heard: w.heard });
    previous = { title, date, sentence: group.sentence };
  }
  if (tasks.length) return tasks;
  const title = makeTitle(text.split('\n').find(l => l.trim()) || '');
  return [{ title, date: '', time: '', repeat: 'none', type: guessType(text), notes: text.trim() === title ? '' : text.trim(), heard: [] }];
}
