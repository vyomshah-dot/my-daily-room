// A short two-note chime, made here so there is no sound file to load.
function makeChime() {
  const rate = 22050, length = rate * 0.9, view = new DataView(new ArrayBuffer(44 + length * 2));
  const word = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF'); view.setUint32(4, 36 + length * 2, true); word(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  word(36, 'data'); view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    const t = i / rate, note = (pitch, from) => (t < from ? 0 : Math.sin(2 * Math.PI * pitch * t) * Math.exp(-6 * (t - from)) * Math.min(1, (t - from) * 200));
    view.setInt16(44 + i * 2, (note(659, 0) + note(880, 0.18)) * 11000, true);
  }
  return new Blob([view], { type: 'audio/wav' });
}

const audio = new Audio(URL.createObjectURL(makeChime()));
let unlocked = false;
// "ambient" plays along with your music instead of stopping it, and obeys the iPhone's silent switch.
try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (error) { console.error(error); }

// iPhone only lets a page make sound after a tap has started that same player once, so the first tap plays it muted.
export async function unlock() {
  if (unlocked) return;
  unlocked = true;
  audio.muted = true;
  try { await audio.play(); audio.pause(); } catch { unlocked = false; }
  audio.currentTime = 0;
  audio.muted = false;
}
export function play() {
  unlocked = true;
  audio.muted = false;
  audio.currentTime = 0;
  return audio.play();
}
