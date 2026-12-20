// The photo editor. The opened photo is never changed: edits are settings that are replayed on it.
const $ = s => document.querySelector(s);
const between = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const WHOLE = { x: 0, y: 0, w: 1, h: 1 };
export const NO_EDITS = { turn: 0, flip: false, crop: WHOLE, look: 'natural', light: 0, contrast: 0, colour: 0, warmth: 0 };
const SMALLEST = 0.08;
const MAX_PIXELS = 4096 * 4096; // the largest canvas iPhone Safari allows

const LOOKS = {
  natural: ['Natural', {}],
  vivid: ['Vivid', { contrast: 12, colour: 35 }],
  warm: ['Warm', { light: 5, warmth: 45 }],
  cool: ['Cool', { warmth: -45 }],
  faded: ['Faded', { light: 12, contrast: -35, colour: -20 }],
  mono: ['Black and white', { contrast: 12, colour: -100 }],
  sepia: ['Sepia', { light: 5, colour: -100, warmth: 80 }],
};
const SLIDERS = { light: 'Light', contrast: 'Contrast', colour: 'Colour', warmth: 'Warmth' };
const SHAPES = { Free: 0, Square: 1, '4:5': 4 / 5, '9:16': 9 / 16, '16:9': 16 / 9 };

// ---- Pure rules (tested in photo.test.mjs). A crop is a share of the picture as shown: 0 to 1. ----
export function turnRight(e) {
  const { x, y, w, h } = e.crop;
  return { ...e, turn: (e.turn + (e.flip ? 3 : 1)) % 4, crop: { x: 1 - y - h, y: x, w: h, h: w } };
}
export const flipOver = e => ({ ...e, flip: !e.flip, crop: { ...e.crop, x: 1 - e.crop.x - e.crop.w } });

// The largest centred crop of a shape. "ratio" is width / height in shares, so it already allows for the picture's shape.
export function centred(ratio) {
  const w = Math.min(1, ratio), h = w / ratio;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
// corner is "move", or "nw", "ne", "sw", "se". ratio 0 means free.
export function dragCrop(c, corner, dx, dy, ratio = 0) {
  if (corner === 'move') return { ...c, x: between(c.x + dx, 0, 1 - c.w), y: between(c.y + dy, 0, 1 - c.h) };
  const left = corner.includes('w'), top = corner.includes('n');
  const fixedX = left ? c.x + c.w : c.x, fixedY = top ? c.y + c.h : c.y; // the opposite corner stays put
  const roomX = left ? fixedX : 1 - fixedX, roomY = top ? fixedY : 1 - fixedY;
  let w = between(c.w + (left ? -dx : dx), Math.min(SMALLEST, roomX), roomX), h = between(c.h + (top ? -dy : dy), Math.min(SMALLEST, roomY), roomY);
  if (ratio) {
    w = Math.min(Math.max(w, h * ratio), roomX, roomY * ratio);
    h = w / ratio;
  }
  return { x: left ? fixedX - w : fixedX, y: top ? fixedY - h : fixedY, w, h };
}

// Changes red, green, blue, alpha bytes in place.
export function tone(px, edits) {
  const look = LOOKS[edits.look][1], get = k => between(edits[k] + (look[k] || 0), -100, 100);
  const light = get('light'), contrast = get('contrast'), colour = get('colour'), warmth = get('warmth');
  if (!light && !contrast && !colour && !warmth) return px;
  const gamma = 2 ** (-light / 100), steep = contrast > 0 ? 1 + contrast / 100 : 1 + contrast / 150, keep = 1 + colour / 100;
  const table = gain => Uint8ClampedArray.from({ length: 256 }, (_, v) => (((v / 255) ** gamma * 255 - 128) * steep + 128) * gain);
  const red = table(1 + warmth / 450), green = table(1), blue = table(1 - warmth / 350);
  const whole = v => (v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0);
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2], grey = 0.299 * r + 0.587 * g + 0.114 * b;
    px[i] = red[whole(grey + (r - grey) * keep)];
    px[i + 1] = green[whole(grey + (g - grey) * keep)];
    px[i + 2] = blue[whole(grey + (b - grey) * keep)];
  }
  return px;
}

// A small copy for the library grid, so a page of tiles never decodes every full photo.
async function makeThumb(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 360 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(done => c.toBlob(done, 'image/jpeg', 0.8));
  } catch (error) { console.warn(error); return null; } finally { URL.revokeObjectURL(url); }
}
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  e.append(...kids.flat().filter(k => k !== false && k != null));
  return e;
};
const megabytes = bytes => (bytes / 1048576 < 0.1 ? '<0.1' : (bytes / 1048576).toFixed(1));

// ---- The screen ----
// photos: the library, a Map of { id, name, blob, thumb, added, edits }. Each photo keeps its own edits.
export function initPhoto({ toast, photos, savePhoto, removePhotos, openId, keepOpen, legacy, dropLegacy, toBoard }) {
  const stage = $('#photo-stage'), frame = $('#photo-frame'), canvas = $('#photo-canvas'), cropBox = $('#crop-box'), file = $('#photo-file'), shelf = $('#photo-empty');
  let image = null, edits = { ...NO_EDITS }, history = [], panel = 'crop', shape = 'Free', base = null, baseKey = '', ready = null, queued = false, giveBack = null; // giveBack: set while editing a picture that is on the board
  let current = null, picking = false, picked = new Set(), tileUrls = [];
  const keepEdits = e => { if (current && photos.has(current.id)) { current = { ...photos.get(current.id), edits: e }; photos.set(current.id, current); savePhoto(current).catch(() => {}); } };

  const shownSize = () => (edits.turn % 2 ? [image.naturalHeight, image.naturalWidth] : [image.naturalWidth, image.naturalHeight]);

  // Draws the turned, flipped and cropped photo, no larger than the given number of pixels.
  function drawShape(target, crop, maxPixels) {
    const [W, H] = shownSize(), w = crop.w * W, h = crop.h * H, k = Math.min(1, Math.sqrt(maxPixels / (w * h)));
    target.width = Math.max(1, Math.floor(w * k));
    target.height = Math.max(1, Math.floor(h * k));
    const ctx = target.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; // saved photos have no transparency
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.scale(target.width / w, target.height / h);
    ctx.translate(-crop.x * W, -crop.y * H);
    if (edits.flip) { ctx.translate(W, 0); ctx.scale(-1, 1); }
    ctx.translate(W / 2, H / 2);
    ctx.rotate((edits.turn * Math.PI) / 2);
    ctx.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    ctx.resetTransform();
    return ctx;
  }

  function draw() {
    queued = false;
    if (!image || !stage.clientWidth) return;
    const crop = panel === 'crop' ? WHOLE : edits.crop, key = JSON.stringify([edits.turn, edits.flip, crop]);
    if (key !== baseKey) { // only redraw the photo itself when its shape changed
      const ctx = drawShape(canvas, crop, 700000);
      base = ctx.getImageData(0, 0, canvas.width, canvas.height);
      baseKey = key;
    }
    const copy = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
    tone(copy.data, edits);
    canvas.getContext('2d').putImageData(copy, 0, 0);
    const k = Math.min((stage.clientWidth - 24) / canvas.width, (stage.clientHeight - 24) / canvas.height);
    frame.style.width = `${canvas.width * k}px`;
    frame.style.height = `${canvas.height * k}px`;
    cropBox.hidden = panel !== 'crop';
    Object.assign(cropBox.style, { left: `${edits.crop.x * 100}%`, top: `${edits.crop.y * 100}%`, width: `${edits.crop.w * 100}%`, height: `${edits.crop.h * 100}%` });
  }
  function redraw() { if (!queued) { queued = true; requestAnimationFrame(draw); } }

  function render() {
    for (const id of ['photo-tools', 'photo-stage', 'photo-panels']) $(`#${id}`).hidden = !image;
    shelf.hidden = !!image;
    if (!image) return renderLibrary();
    $('#photo-tools [data-act=remove]').hidden = !current; // a board picture is deleted on the board
    for (const b of document.querySelectorAll('#photo-panels [data-panel]')) b.setAttribute('aria-pressed', b.dataset.panel === panel);
    for (const p of document.querySelectorAll('#photo-panels [data-for]')) p.hidden = p.dataset.for !== panel;
    for (const b of document.querySelectorAll('#photo-panels [data-shape]')) b.setAttribute('aria-pressed', b.dataset.shape === shape);
    for (const b of document.querySelectorAll('#photo-panels [data-look]')) b.setAttribute('aria-pressed', b.dataset.look === edits.look);
    for (const r of document.querySelectorAll('#photo-panels input[type=range]')) { r.value = edits[r.name]; r.nextElementSibling.textContent = edits[r.name]; }
    $('#photo-tools [data-act=board]').textContent = giveBack ? 'Update board' : 'To board';
    $('#photo-tools [data-act=undo]').disabled = !history.length;
    redraw();
  }

  const ratio = () => { const [W, H] = shownSize(); return SHAPES[shape] * H / W; };
  function commit(next, before = edits) { // one step that Undo can take back
    if (JSON.stringify(next) === JSON.stringify(before)) return;
    history.push(before);
    edits = next;
    ready = null;
    keepEdits(edits);
    render();
  }

  async function load(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const next = new Image();
      next.src = url;
      await next.decode();
      if (image) URL.revokeObjectURL(image.src);
      image = next; // its address is kept: Safari may need to read the photo again for the full-size save
      baseKey = '';
      return true;
    } catch (error) {
      console.error(error);
      URL.revokeObjectURL(url);
      return false;
    }
  }
  // A picture from the board opens on its own and goes back there; it is not added to the library.
  async function open(blob, done = null, record = null) {
    if (!(await load(blob))) return toast('That photo could not be opened.');
    giveBack = done;
    current = record;
    edits = { ...NO_EDITS, ...(record?.edits || {}) };
    history = [];
    shape = 'Free';
    panel = 'crop';
    ready = null;
    keepOpen(record ? record.id : '');
    render();
  }
  const openRecord = rec => open(rec.blob, null, rec);
  function closeEditor() {
    if (image) URL.revokeObjectURL(image.src);
    image = null; current = null; giveBack = null; history = []; ready = null; baseKey = '';
    keepOpen('');
    render();
  }

  // ---- The library ----
  async function addFiles(list) {
    const files = [...list].filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(f.name));
    if (!files.length) return toast('Those files are not photos.');
    const added = [];
    for (const f of files) {
      const rec = { id: crypto.randomUUID(), name: f.name || 'Photo', blob: f, thumb: await makeThumb(f), added: Date.now(), edits: { ...NO_EDITS } };
      photos.set(rec.id, rec);
      added.push(rec);
    }
    try { await savePhoto(...added); } catch { return; } // the app has already said it could not save
    if (added.length === 1) openRecord(added[0]);
    else { render(); toast(`${added.length} photos added`); }
  }
  async function forget(ids) {
    const gone = ids.map(id => photos.get(id)).filter(Boolean);
    if (!gone.length) return;
    if (current && ids.includes(current.id)) closeEditor();
    gone.forEach(p => photos.delete(p.id));
    picked.clear();
    picking = false;
    await removePhotos(...gone.map(p => p.id));
    render();
    toast(gone.length === 1 ? 'Photo deleted' : `${gone.length} photos deleted`, async () => { gone.forEach(p => photos.set(p.id, p)); await savePhoto(...gone); render(); });
  }
  function renderLibrary() {
    tileUrls.forEach(u => URL.revokeObjectURL(u));
    tileUrls = [];
    const list = [...photos.values()].sort((a, b) => b.added - a.added), bytes = list.reduce((n, p) => n + (p.blob?.size || 0) + (p.thumb?.size || 0), 0);
    const tile = p => {
      const url = URL.createObjectURL(p.thumb || p.blob), on = picked.has(p.id);
      tileUrls.push(url);
      return el('li', {}, el('button', { class: `tile${on ? ' on' : ''}`, 'data-photo': p.id, 'aria-pressed': picking ? String(on) : false,
        'aria-label': `${picking ? (on ? 'Selected: ' : 'Select: ') : 'Open: '}${p.name}, added ${new Date(p.added).toLocaleDateString()}` },
      el('img', { src: url, alt: '', loading: 'lazy' }), picking && el('span', { class: 'mark', 'aria-hidden': 'true' }, on ? '✓' : ''),
      JSON.stringify(p.edits || NO_EDITS) !== JSON.stringify(NO_EDITS) && el('span', { class: 'edited' }, 'Edited')));
    };
    shelf.replaceChildren(
      el('div', { class: 'top' }, el('h1', {}, 'Photos'), list.length && el('button', { 'data-act': picking ? 'done-picking' : 'pick' }, picking ? 'Done' : 'Select')),
      el('p', { class: 'meta' }, list.length ? `${list.length} ${list.length === 1 ? 'photo' : 'photos'} · about ${megabytes(bytes)} MB on this phone` : 'Crop, turn and adjust photos. They stay on this device, and your originals are never changed.'),
      picking ? el('div', { class: 'bar' }, el('button', { 'data-act': 'pick-all' }, picked.size === list.length ? 'Select none' : 'Select all'),
        el('button', { 'data-act': 'delete-picked', class: 'danger', ...(picked.size ? {} : { disabled: true }) }, picked.size ? `Delete ${picked.size}` : 'Delete'))
        : el('div', { class: 'bar' }, el('button', { 'data-act': 'open', class: 'primary' }, list.length ? 'Add photos' : 'Choose photos')),
      list.length ? el('ul', { class: 'shelf' }, list.map(tile)) : null,
      list.length ? el('p', { class: 'hint' }, 'Tap a photo to edit it, or Select to delete several. A photo you put on the board is a separate copy, so it stays there. Photos are not in backups: save the ones you need to Files.') : null);
  }


  async function finished() { // the full-size photo with every edit
    const full = document.createElement('canvas'), ctx = drawShape(full, edits.crop, MAX_PIXELS);
    for (let y = 0; y < full.height; y += 512) { // in strips, to use less memory
      const strip = ctx.getImageData(0, y, full.width, Math.min(512, full.height - y));
      tone(strip.data, edits);
      ctx.putImageData(strip, 0, y);
    }
    const blob = await new Promise(done => full.toBlob(done, 'image/jpeg', 0.92));
    full.width = full.height = 0; // gives the memory back at once
    if (!blob) throw new Error('The photo is too large for this device.');
    return blob;
  }
  async function save() {
    const when = new Date(), two = n => String(n).padStart(2, '0');
    const name = `photo-${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())}-${two(when.getHours())}${two(when.getMinutes())}.jpg`;
    try {
      const picture = ready || new File([await finished()], name, { type: 'image/jpeg' });
      ready = null;
      if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [picture] })) {
        try { await navigator.share({ files: [picture] }); } catch (error) {
          if (error.name === 'AbortError') return;
          if (error.name !== 'NotAllowedError') throw error;
          ready = picture; // a slow photo can outlast the tap; the share sheet then needs a second one
          return toast('Your photo is ready. Tap Save once more.');
        }
        toast('Done');
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(picture);
        a.download = picture.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        toast('Photo saved to Downloads');
      }
    } catch (error) { console.error(error); toast('The photo could not be saved. Your original is safe.'); }
  }

  // ---- Controls ----
  file.addEventListener('change', () => { if (file.files.length) addFiles(file.files); file.value = ''; });
  $('#photos').addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const { act } = b.dataset;
    if (b.dataset.photo) {
      const id = b.dataset.photo;
      if (!picking) return photos.has(id) && openRecord(photos.get(id));
      picked.has(id) ? picked.delete(id) : picked.add(id);
      return render();
    }
    if (act === 'open') file.click();
    else if (act === 'library') closeEditor();
    else if (act === 'remove') { if (current) forget([current.id]); }
    else if (act === 'pick') { picking = true; picked.clear(); render(); }
    else if (act === 'done-picking') { picking = false; picked.clear(); render(); }
    else if (act === 'pick-all') { picked = picked.size === photos.size ? new Set() : new Set(photos.keys()); render(); }
    else if (act === 'delete-picked') forget([...picked]);
    else if (act === 'undo') { edits = history.pop(); shape = 'Free'; ready = null; keepEdits(edits); render(); }
    else if (act === 'reset') { shape = 'Free'; commit({ ...NO_EDITS }); render(); }
    else if (act === 'save') save();
    else if (act === 'board') { try { (giveBack || toBoard)(await finished()); giveBack = null; } catch (error) { console.error(error); toast('The photo could not be added.'); } }
    else if (act === 'turn') { shape = 'Free'; commit(turnRight(edits)); }
    else if (act === 'flip') commit(flipOver(edits));
    else if (b.dataset.panel) { panel = b.dataset.panel; render(); }
    else if (b.dataset.shape) { shape = b.dataset.shape; commit({ ...edits, crop: SHAPES[shape] ? centred(ratio()) : edits.crop }); render(); }
    else if (b.dataset.look) commit({ ...edits, look: b.dataset.look });
  });

  let sliding = null; // the settings before this slide, so one slide is one Undo
  $('#photo-panels').addEventListener('input', e => {
    if (e.target.type !== 'range') return;
    sliding ||= edits;
    edits = { ...edits, [e.target.name]: Number(e.target.value) };
    e.target.nextElementSibling.textContent = e.target.value;
    redraw();
  });
  $('#photo-panels').addEventListener('change', e => {
    if (e.target.type !== 'range' || !sliding) return;
    const before = sliding;
    sliding = null;
    commit(edits, before);
  });

  let drag = null;
  cropBox.addEventListener('pointerdown', e => {
    if (drag || e.button) return;
    cropBox.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, corner: e.target.dataset.corner || 'move', x: e.clientX, y: e.clientY, before: edits };
  });
  cropBox.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const dx = (e.clientX - drag.x) / frame.clientWidth, dy = (e.clientY - drag.y) / frame.clientHeight;
    edits = { ...edits, crop: dragCrop(drag.before.crop, drag.corner, dx, dy, ratio()) };
    redraw();
  });
  const drop = e => {
    if (drag?.id !== e.pointerId) return;
    const { before } = drag;
    drag = null;
    commit(edits, before);
  };
  cropBox.addEventListener('pointerup', drop);
  cropBox.addEventListener('pointercancel', drop);
  cropBox.addEventListener('keydown', e => {
    const step = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key];
    if (!step) return;
    e.preventDefault();
    commit({ ...edits, crop: dragCrop(edits.crop, e.target.dataset.corner || 'move', ...step, ratio()) });
  });

  // Build the chips and sliders from the lists above, so each name is written once.
  const button = (key, value, label) => { const b = document.createElement('button'); b.dataset[key] = value; b.textContent = label; return b; };
  $('#photo-shapes').append(...Object.keys(SHAPES).map(s => button('shape', s, s)));
  $('#photo-looks').append(...Object.entries(LOOKS).map(([k, [label]]) => button('look', k, label)));
  $('#photo-sliders').append(...Object.entries(SLIDERS).map(([name, words]) => {
    const label = document.createElement('label'), range = document.createElement('input'), text = document.createElement('span'), value = document.createElement('output');
    text.textContent = words;
    Object.assign(range, { type: 'range', name, min: -100, max: 100, value: 0 });
    label.append(text, range, value);
    return label;
  }));
  new ResizeObserver(redraw).observe(stage);
  // The single photo kept before the library existed becomes the library's first photo, and its old copy is removed.
  (async () => {
    if (legacy?.photo && !photos.size) {
      const rec = { id: crypto.randomUUID(), name: 'Photo', blob: legacy.photo, thumb: await makeThumb(legacy.photo), added: Date.now(), edits: { ...NO_EDITS, ...(legacy.edits || {}) } };
      photos.set(rec.id, rec);
      await savePhoto(rec);
      openId = rec.id;
    }
    if (legacy?.photo || legacy?.edits) dropLegacy();
    if (openId && photos.has(openId)) openRecord(photos.get(openId)); // carry on where you left off
    else render();
  })();
  return { render, openFor: open };
}
