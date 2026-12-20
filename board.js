// The whiteboard. Positions are in "world" units; view = {x, y, s} maps them to the screen.
const $ = s => document.querySelector(s);
const SVG = 'http://www.w3.org/2000/svg';
const between = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const hasText = item => ['note', 'box', 'circle'].includes(item.kind);

// A note card shows the note itself (by noteId), so there is only ever one copy of the words.
const cardHeight = text => Math.min(260, 58 + 24 * text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 15)), 0));

export function initBoard({ items, save, remove, toast, editText, noteOf, openNote, editImage, savedView, saveView }) {
  const canvas = $('#canvas'), world = $('#world'), lines = $('#lines'), hint = $('#board-hint'), file = $('#image-file');
  const els = new Map(), pointers = new Map();
  let view = { x: 0, y: 0, s: 1, ...savedView }, selected = null, gesture = null, arrowMode = false;

  const handle = document.createElement('div');
  handle.id = 'handle';

  const toWorld = (px, py) => ({ x: (px - view.x) / view.s, y: (py - view.y) / view.s });
  const point = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const solid = () => [...items.values()].filter(i => i.kind !== 'arrow');

  function applyView() {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
    const gap = 26 * view.s;
    canvas.style.backgroundSize = `${gap}px ${gap}px`;
    canvas.style.backgroundPosition = `${view.x}px ${view.y}px`;
    handle.style.transform = `scale(${1 / view.s})`;
  }
  function zoomAt(px, py, s) {
    const at = toWorld(px, py);
    s = between(s, 0.15, 4);
    view = { s, x: px - at.x * s, y: py - at.y * s };
    applyView();
  }
  function fit() {
    const all = solid(), box = canvas.getBoundingClientRect();
    if (!all.length || !box.width) view = { x: 0, y: 0, s: 1 };
    else {
      const x1 = Math.min(...all.map(i => i.x)), y1 = Math.min(...all.map(i => i.y));
      const w = Math.max(...all.map(i => i.x + i.w)) - x1, h = Math.max(...all.map(i => i.y + i.h)) - y1;
      const s = between(Math.min((box.width - 40) / w, (box.height - 190) / h), 0.15, 1.2);
      view = { s, x: (box.width - w * s) / 2 - x1 * s, y: (box.height - h * s) / 2 - y1 * s };
    }
    applyView();
    saveView(view);
  }

  function place(item) {
    Object.assign(els.get(item.id).style, { left: `${item.x}px`, top: `${item.y}px`, width: `${item.w}px`, height: `${item.h}px`, zIndex: item.z });
    if (item.id === selected) Object.assign(handle.style, { left: `${item.x + item.w}px`, top: `${item.y + item.h}px` });
  }

  // Where a line from an item's centre towards a target crosses the item's edge.
  function edge(item, to) {
    const cx = item.x + item.w / 2, cy = item.y + item.h / 2, dx = to.x - cx, dy = to.y - cy;
    if (!dx && !dy) return { x: cx, y: cy };
    const rx = item.w / 2 + 5, ry = item.h / 2 + 5;
    const k = item.kind === 'circle' ? 1 / Math.hypot(dx / rx, dy / ry) : Math.min(rx / Math.abs(dx || 1e-9), ry / Math.abs(dy || 1e-9));
    return { x: cx + dx * k, y: cy + dy * k };
  }
  function ends(arrow) {
    const from = items.get(arrow.a), to = items.get(arrow.b);
    const mid = i => ({ x: i.x + i.w / 2, y: i.y + i.h / 2 });
    const p = from ? mid(from) : { x: arrow.x, y: arrow.y }, q = to ? mid(to) : { x: arrow.x2, y: arrow.y2 };
    return [from ? edge(from, q) : p, to ? edge(to, p) : q];
  }
  function drawArrows(extra) {
    const arrows = [...items.values()].filter(i => i.kind === 'arrow');
    lines.replaceChildren(...[...arrows, ...(extra ? [extra] : [])].flatMap(arrow => {
      const [p, q] = ends(arrow);
      return ['hit', arrow.id === selected ? 'selected' : 'line'].map(cls => {
        const line = document.createElementNS(SVG, 'line');
        for (const [k, v] of Object.entries({ x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: cls })) line.setAttribute(k, v);
        if (cls === 'hit') line.dataset.id = arrow.id; else line.setAttribute('marker-end', 'url(#head)');
        return line;
      });
    }));
  }

  function render() {
    for (const [id, el] of els) if (!items.has(id)) { el.remove(); els.delete(id); }
    if (!items.has(selected)) selected = null;
    for (const item of solid()) {
      let el = els.get(item.id);
      if (!el) {
        el = document.createElement('div');
        el.dataset.id = item.id;
        el.tabIndex = 0;
        el.setAttribute('role', 'group');
        if (item.kind === 'image') { const img = new Image(); img.src = item.src; img.alt = ''; el.append(img); }
        els.set(item.id, el);
        world.append(el);
      }
      const note = item.noteId && noteOf(item.noteId);
      el.className = `item ${item.kind} ${item.noteId ? 'card ' : ''}c${item.color}${item.id === selected ? ' selected' : ''}`;
      el.setAttribute('aria-label', `${item.kind}: ${note?.text || item.text || 'no text'}`);
      if (note) {
        const words = document.createElement('div'), when = document.createElement('time');
        words.textContent = note.text;
        when.textContent = note.when;
        el.replaceChildren(words, when);
      } else if (hasText(item)) el.textContent = item.text;
      place(item);
    }
    const current = items.get(selected);
    if (current && current.kind !== 'arrow') { handle.style.zIndex = 1e7; world.append(handle); } else handle.remove();
    drawArrows();
    $('#item-tools').hidden = !current;
    $('#add-tools').hidden = !!current;
    if (current) {
      for (const b of document.querySelectorAll('#item-tools [data-color]')) {
        b.hidden = !hasText(current);
        b.setAttribute('aria-pressed', current.color === Number(b.dataset.color));
      }
      $('#item-tools [data-act=edit]').hidden = current.kind === 'arrow';
      $('#item-tools [data-act=front]').hidden = current.kind === 'arrow';
    }
    $('#add-tools [data-act=arrow]').setAttribute('aria-pressed', arrowMode);
    hint.textContent = arrowMode ? 'Drag from one thing to another.' : items.size ? '' : 'Add a note, shape or image below. Drag to move, pinch to zoom.';
    applyView();
  }
  const select = id => { selected = id; render(); };

  function add(kind, more = {}) {
    const box = canvas.getBoundingClientRect(), centre = toWorld(box.width / 2, box.height / 2 - 40), all = solid();
    const [w, h] = more.w ? [more.w, more.h] : kind === 'note' ? [180, 130] : [150, 110], shift = (all.length % 5) * 14;
    const item = { id: crypto.randomUUID(), kind, x: centre.x - w / 2 + shift, y: centre.y - h / 2 + shift, w, h,
      z: Math.max(0, ...all.map(i => i.z)) + 1, text: '', color: kind === 'note' ? 0 : 4, ...more };
    save(item);
    select(item.id);
    if (kind === 'note') edit(item);
  }
  function edit(item) {
    if (item.noteId) return openNote(item.noteId);
    editText(item.kind === 'note' ? 'Board note' : 'Text', item.text, text => {
      item.text = text;
      render();
      const el = els.get(item.id);
      if (el.scrollHeight > item.h) { item.h = el.scrollHeight + 4; render(); } // grow to show all the words
      save(item);
    });
  }
  function removeItem(id) { // its arrows go with it
    const gone = [...items.values()].filter(i => i.id === id || (i.kind === 'arrow' && [i.a, i.b].includes(id)));
    remove(gone.map(i => i.id));
    return gone;
  }
  function removeSelected() {
    const isCard = !!items.get(selected).noteId, gone = removeItem(selected);
    render();
    toast(isCard ? 'Taken off the board. It is still in Notes.' : 'Deleted from board', () => { save(...gone); render(); });
  }

  const cardFor = noteId => solid().find(i => i.noteId === noteId);
  function addCard(note) {
    const all = solid(), box = canvas.getBoundingClientRect(), w = 180, h = cardHeight(note.text), gap = 16;
    // Start in the middle of the screen if the board is open, otherwise at the top left of what is there.
    const from = box.width ? toWorld(box.width / 2 - w * view.s / 2, box.height / 3 - h * view.s / 2)
      : { x: Math.min(...all.map(i => i.x)), y: Math.min(...all.map(i => i.y)) };
    const start = all.length ? from : { x: 24, y: 24 };
    const free = p => all.every(i => p.x + w + gap <= i.x || i.x + i.w + gap <= p.x || p.y + h + gap <= i.y || i.y + i.h + gap <= p.y);
    let spot = start;
    for (let n = 0; n < 3000 && !free(spot); n++) spot = { x: start.x + (n % 3) * (w + gap), y: start.y + Math.floor(n / 3) * 40 };
    const item = { id: crypto.randomUUID(), kind: 'note', noteId: note.id, ...spot, w, h, z: Math.max(0, ...all.map(i => i.z)) + 1, text: '', color: 0 };
    save(item);
    if (box.width) {
      view = { ...view, x: box.width / 2 - (item.x + w / 2) * view.s, y: box.height / 2 - (item.y + h / 2) * view.s };
      saveView(view);
    }
  }

  async function addImage(blob, old) { // with old, the new picture takes its place
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; // JPEG has no transparency
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const src = c.toDataURL('image/jpeg', 0.85);
      if (items.has(old?.id)) { // a new id, because the GitHub copy sends each picture once, by its id
        const item = { ...old, id: crypto.randomUUID(), src, h: Math.max(40, old.w * c.height / c.width) };
        const arrows = [...items.values()].filter(i => i.kind === 'arrow' && [i.a, i.b].includes(old.id)).map(i => ({ ...i, a: i.a === old.id ? item.id : i.a, b: i.b === old.id ? item.id : i.b }));
        await save(item, ...arrows);
        remove([old.id]);
        return select(item.id);
      }
      const show = Math.min(1, 240 / Math.max(c.width, c.height));
      add('image', { src, w: Math.max(60, c.width * show), h: Math.max(40, c.height * show) });
    } catch (error) { console.error(error); toast('That image could not be opened.'); } finally { URL.revokeObjectURL(url); }
  }

  // ---- Gestures ----
  function finish() { // save whatever the last gesture changed
    if (gesture?.item && gesture.moved) save(gesture.item);
    if (['pan', 'pinch'].includes(gesture?.type)) saveView(view);
    gesture = null;
  }
  const startPan = p => { gesture = { type: 'pan', from: p, view0: view }; };

  canvas.addEventListener('pointerdown', e => {
    if (e.button || pointers.size >= 2) return;
    canvas.setPointerCapture(e.pointerId);
    const p = point(e), at = toWorld(p.x, p.y);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      finish();
      drawArrows();
      const [a, b] = pointers.values();
      gesture = { type: 'pinch', gap: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: view.s, at: toWorld((a.x + b.x) / 2, (a.y + b.y) / 2) };
      return;
    }
    const item = items.get(e.target.closest('[data-id]')?.dataset.id);
    if (arrowMode) {
      const a = item && item.kind !== 'arrow' ? item.id : '';
      gesture = { type: 'arrow', from: p, draft: { id: '', kind: 'arrow', x: at.x, y: at.y, x2: at.x, y2: at.y, a, b: '' } };
    } else if (e.target === handle) gesture = { type: 'resize', item: items.get(selected), from: p, start: { ...items.get(selected) } };
    else if (item) gesture = { type: 'move', item, from: p, start: { ...item } };
    else startPan(p);
  });

  canvas.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId) || !gesture) return;
    const p = point(e);
    pointers.set(e.pointerId, p);
    if (gesture.type === 'pinch') {
      const [a, b] = pointers.values(), s = between(gesture.s0 * Math.hypot(a.x - b.x, a.y - b.y) / gesture.gap, 0.15, 4);
      view = { s, x: (a.x + b.x) / 2 - gesture.at.x * s, y: (a.y + b.y) / 2 - gesture.at.y * s };
      return applyView();
    }
    const dx = p.x - gesture.from.x, dy = p.y - gesture.from.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 6) return;
    gesture.moved = true;
    const { item, start } = gesture, wx = dx / view.s, wy = dy / view.s;
    if (gesture.type === 'pan') { view = { ...view, x: gesture.view0.x + dx, y: gesture.view0.y + dy }; return applyView(); }
    if (gesture.type === 'arrow') {
      const at = toWorld(p.x, p.y);
      Object.assign(gesture.draft, { x2: at.x, y2: at.y });
      return drawArrows(gesture.draft);
    }
    if (gesture.type === 'resize') {
      item.w = Math.max(60, start.w + wx);
      item.h = item.kind === 'image' ? item.w * start.h / start.w : Math.max(40, start.h + wy);
    } else {
      item.x = start.x + wx; item.y = start.y + wy;
      if (item.kind === 'arrow') { item.x2 = start.x2 + wx; item.y2 = start.y2 + wy; }
    }
    if (item.kind !== 'arrow') place(item);
    drawArrows();
  });

  function up(e) {
    if (!pointers.delete(e.pointerId) || !gesture) return;
    const g = gesture, p = point(e);
    finish();
    if (g.type === 'pinch') { const [left] = pointers.values(); if (left) { startPan(left); gesture.moved = true; } return; }
    if (e.type === 'pointercancel') return render();
    if (g.type === 'arrow') {
      arrowMode = false;
      const at = toWorld(p.x, p.y);
      const target = solid().filter(i => at.x >= i.x && at.x <= i.x + i.w && at.y >= i.y && at.y <= i.y + i.h).sort((a, b) => b.z - a.z)[0];
      if (g.moved && !(target && target.id === g.draft.a)) save({ ...g.draft, id: crypto.randomUUID(), b: target?.id || '' });
      return render();
    }
    if (g.moved) return;
    if (g.type === 'pan') select(null);
    else if (g.type === 'move' && g.item.id === selected && hasText(g.item)) edit(g.item);
    else if (g.type === 'move') select(g.item.id);
  }
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const p = point(e);
    if (e.ctrlKey || e.metaKey) zoomAt(p.x, p.y, view.s * Math.exp(-e.deltaY / 300));
    else { view = { ...view, x: view.x - e.deltaX, y: view.y - e.deltaY }; applyView(); }
    saveView(view);
  }, { passive: false });

  canvas.addEventListener('keydown', e => {
    const item = items.get(e.target.dataset?.id), step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
    if (!item) return;
    if (step) { item.x += step[0]; item.y += step[1]; save(item); render(); }
    else if (e.key === 'Enter') { select(item.id); if (hasText(item)) edit(item); }
    else if (e.key === 'Delete') { selected = item.id; removeSelected(); }
    else return;
    e.preventDefault();
  });

  $('#board').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const item = items.get(selected), act = b.dataset.act, box = canvas.getBoundingClientRect();
    if (b.dataset.color) { item.color = Number(b.dataset.color); save(item); render(); }
    else if (act === 'in' || act === 'out') { zoomAt(box.width / 2, box.height / 2, view.s * (act === 'in' ? 1.25 : 0.8)); saveView(view); }
    else if (act === 'fit') fit();
    else if (act === 'arrow') { arrowMode = !arrowMode; render(); }
    else if (act === 'image') file.click();
    else if (act === 'edit' && item.kind === 'image') {
      const [head, content] = item.src.split(',');
      editImage(new Blob([Uint8Array.from(atob(content), c => c.charCodeAt(0))], { type: head.slice(5, -7) }), blob => addImage(blob, item));
    } else if (act === 'edit') edit(item);
    else if (act === 'note') openNote(); // the same kind of note as in Notes, with its card here
    else if (act === 'delete') removeSelected();
    else if (act === 'front') { item.z = Math.max(...solid().map(i => i.z)) + 1; save(item); render(); }
    else add(act);
  });
  file.addEventListener('change', () => { if (file.files[0]) addImage(file.files[0]); file.value = ''; });

  let fitNext = false;
  return {
    addCard,
    addImage,
    hasCard: noteId => !!cardFor(noteId),
    removeCard: noteId => (cardFor(noteId) ? removeItem(cardFor(noteId).id) : []),
    growCard(note) { const item = cardFor(note.id), h = cardHeight(note.text); if (item && h > item.h) { item.h = h; save(item); } },
    render() { render(); if (fitNext) { fitNext = false; fit(); } },
    reset() { selected = null; els.forEach(el => el.remove()); els.clear(); fitNext = true; }, // after a restore
  };
}
