// Business details, navigation state and the enquiry form.
import { SITE } from './content.js';
const $ = s => document.querySelector(s);

for (const el of document.querySelectorAll('[data-t]')) {
  const v = SITE[el.dataset.t]; el.textContent = v;
  if (el.dataset.h === 'tel') el.href = 'tel:' + v.replace(/[^+\d]/g, '');
  if (el.dataset.h === 'mail') el.href = 'mailto:' + v;
}
$('#sample').hidden = !SITE.isSample;

const links = [...document.querySelectorAll('nav a.opt')];
const io = new IntersectionObserver(es => es.forEach(e => {
  const a = links.find(l => l.hash === '#' + e.target.id);
  if (a) e.isIntersecting ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current');
}), { rootMargin: '-50% 0px -50% 0px' });
document.querySelectorAll('.venue').forEach(s => io.observe(s));


// Text blocks stay pinned while the camera moves, then fade as they scroll away.
const panels = [...document.querySelectorAll('.panel')];
const fade = () => panels.forEach(p => {
  const top = p.getBoundingClientRect().top;                       // 0 while pinned, negative once released
  const o = Math.max(0, Math.min(1, 1 + top / (innerHeight * .28)));
  p.style.opacity = o; p.style.visibility = o ? '' : 'hidden';
});
addEventListener('scroll', fade, { passive: true }); addEventListener('resize', fade); fade();

// Menu links land where a venue's text is in view, not in the middle of a transition.
const land = { '#weddings': 0, '#concerts': .17, '#corporate': .17 };
const go = h => { const el = h in land && $(h); if (el) scrollTo({ top: el.offsetTop + el.offsetHeight * land[h], behavior: 'instant' }); return !!el; };
document.querySelectorAll('nav a').forEach(a => a.addEventListener('click', e => { if (go(a.hash)) { e.preventDefault(); history.replaceState(null, '', a.hash); } }));
if (location.hash) addEventListener('load', () => go(location.hash));

$('#form').addEventListener('submit', e => {
  e.preventDefault();
  const f = new FormData(e.target), g = k => (f.get(k) || '').toString().trim();
  const day = g('date') && new Date(g('date') + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  const text = [`Hello ${SITE.name}, I would like to plan an event.`, `Name: ${g('name')}`, `Contact: ${g('contact')}`, `Event: ${g('type')}`,
    day && `Date: ${day}`, g('city') && `City: ${g('city')}`, g('guests') && `Guests: ${g('guests')}`, g('msg') && `Notes: ${g('msg')}`].filter(Boolean).join('\n');
  $('#msg').textContent = text;
  $('#wa').hidden = !SITE.whatsapp;
  if (SITE.whatsapp) { $('#wa').href = `https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent(text)}`; $('#wa').target = '_blank'; $('#wa').rel = 'noopener'; }
  $('#copy').textContent = 'Copy message';
  $('#out').hidden = false;
});
$('#copy').addEventListener('click', async e => {
  try { await navigator.clipboard.writeText($('#msg').textContent); e.target.textContent = 'Copied'; }
  catch { getSelection().selectAllChildren($('#msg')); e.target.textContent = 'Selected, now press Ctrl+C'; }
});
