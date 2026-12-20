// Fills in what older iPhones lack, back to iOS 14. Newer iPhones keep using their own built-in versions.
crypto.randomUUID ||= () => '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));

// Messages and cards sit inside an open form, because a form covers everything outside it.
export const showPop = el => { (document.querySelector('dialog[open]') || document.body).append(el); el.hidden = false; };

for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('close', () => document.body.append(...d.querySelectorAll('#toast, #alert')));
  if (d.showModal) continue; // built in since iOS 15.4
  let before, pressed;
  d.setAttribute('role', 'dialog');
  d.setAttribute('aria-modal', 'true');
  d.returnValue = '';
  d.showModal = () => { before = document.activeElement; d.setAttribute('open', ''); };
  d.close = value => {
    if (!d.hasAttribute('open')) return;
    if (value !== undefined) d.returnValue = value;
    d.removeAttribute('open');
    before?.focus();
    setTimeout(() => d.dispatchEvent(new Event('close'))); // the built-in one also tells the app a moment later
  };
  d.addEventListener('click', e => { const b = e.target.closest('button'); if (b?.type === 'submit') pressed = b.value; }, true);
  d.addEventListener('submit', e => { e.preventDefault(); d.close(pressed); });
}
