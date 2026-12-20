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

// ---- The screen ----
export function initPhoto({ toast, savedPhoto, savedEdits, keepPhoto, keepEdits, toBoard }) {
  const stage = $('#photo-stage'), frame = $('#photo-frame'), canvas = $('#photo-canvas'), cropBox = $('#crop-box'), file = $('#photo-file');
  let image = null, edits = { ...NO_EDITS, ...savedEdits }, history = [], panel = 'crop', shape = 'Free', base = null, baseKey = '', ready = null, queued = false, giveBack = null; // giveBack: set while editing a picture that is on the board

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
    $('#photo-empty').hidden = !!image;
    if (!image) return;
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
  async function open(blob, done = null) {
    if (!(await load(blob))) return toast('That photo could not be opened.');
    giveBack = done;
    edits = { ...NO_EDITS };
    history = [];
    shape = 'Free';
    panel = 'crop';
    ready = null;
    keepPhoto(blob);
    keepEdits(edits);
    render();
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
  file.addEventListener('change', () => { if (file.files[0]) open(file.files[0]); file.value = ''; });
  $('#photos').addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const { act } = b.dataset;
    if (act === 'open') file.click();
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
  if (savedPhoto) load(savedPhoto).then(ok => ok && render()); // carry on where you left off
  return { render, openFor: open };
}
