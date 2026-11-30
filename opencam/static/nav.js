// Shared top menu (Apple-style segmented control) + detection toasts, used on every page.
(function () {
  const ITEMS = [
    { id: 'live', label: 'Live', icon: 'camera', href: '/' },
    { id: 'events', label: 'Events', icon: 'image', href: '/#events' },
    { id: 'recs', label: 'Recordings', icon: 'film', href: '/#recordings' },
    { id: 'tv', label: 'TV', icon: 'tv', href: '/tv', tv: true },
  ];
  const onIndex = location.pathname === '/';
  function current() {
    if (location.pathname === '/tv') return 'tv';
    if (location.pathname === '/settings') return 'settings';
    const h = location.hash.slice(1);
    return h === 'events' ? 'events' : (h === 'recordings' || h === 'recs') ? 'recs' : 'live';
  }
  window.buildNav = function (tvEnabled) {
    const nav = document.querySelector('header nav');
    if (!nav) return;
    nav.className = 'menu';
    nav.innerHTML = '';
    const cur = current();
    for (const it of ITEMS) {
      if (it.tv && !tvEnabled) continue;
      const a = document.createElement('a');
      a.href = it.href; a.dataset.id = it.id;
      a.innerHTML = icon(it.icon, 15) + `<span>${it.label}</span>`;
      if (it.id === cur) a.classList.add('on');
      if (onIndex && ['live', 'events', 'recs'].includes(it.id) && typeof window.tab === 'function') {
        a.onclick = (e) => { e.preventDefault(); window.tab(it.id); setOn(it.id); };
      }
      nav.appendChild(a);
    }
  };
  window.setNavOn = setOn;
  function setOn(id) { document.querySelectorAll('header nav.menu a').forEach(a => a.classList.toggle('on', a.dataset.id === id)); }

  // ---------- detection toasts (bottom-right) ----------
  let since = Date.now() / 1000;
  const box = document.createElement('div');
  box.className = 'toasts';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(box));
  const e2 = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  let camNames = {};
  async function names() {
    try { (await (await fetch('/api/status')).json()).cameras.forEach(c => camNames[c.id] = c.name); } catch (e) {}
  }
  function show(ev) {
    const t = document.createElement('div');
    t.className = 'toast-ev';
    const time = new Date(ev.ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    t.innerHTML = `<img src="/snapshots/${ev.snapshot}" alt="">
      <div class="te-txt"><b>${clsIcon(ev.cls, 14)} ${e2(cap(ev.cls))}</b><span>${e2(camNames[ev.camera] || ev.camera)} · ${time}${ev.zones ? ' · ' + e2(ev.zones) : ''}</span></div>
      <button class="te-x" title="Dismiss">${icon('x', 14)}</button>`;
    t.querySelector('.te-x').onclick = (e) => { e.stopPropagation(); close(); };
    t.onclick = () => { close(); (window.TOAST_CLICK || defaultClick)(ev); };
    let timer;
    const close = () => { clearTimeout(timer); t.classList.add('out'); setTimeout(() => t.remove(), 300); };
    const arm = () => { timer = setTimeout(close, 7000); };
    t.onmouseenter = () => clearTimeout(timer); t.onmouseleave = arm;
    box.prepend(t); arm();
    while (box.children.length > 4) box.lastElementChild.remove();
  }
  function defaultClick(ev) { location.href = '/#events'; }
  window.showDetectionToast = show;
  async function poll() {
    if (document.hidden || localStorage.getItem('opencam.toasts') === 'off') return;
    try {
      const rows = await (await fetch(`/api/events?since=${since}&limit=5`)).json();
      if (rows.length) {
        since = Math.max(...rows.map(r => r.ts)) + 0.001;
        if (!Object.keys(camNames).length) await names();
        rows.reverse().forEach(show);
      }
    } catch (e) {}
  }
  names();
  setInterval(poll, 3000);
})();
