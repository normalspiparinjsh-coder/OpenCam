// OpenCam widgets. Each widget: { title, render(el), every (ms) }.
// Which widgets show, and on which side, comes from config.yaml `widgets` (edited in Settings).
const WIDGET_DEFAULTS = { left: [], right: ['clock_digital', 'weather', 'network'] };
const TV_WIDGET_DEFAULTS = { left: ['cctv', 'clock_analog'], right: ['now_playing', 'weather', 'calendar'] };
let WIDGET_CFG = {};  // full config.yaml (set by the page) for widgets that need settings
const WIDGET_TYPES = {
  clock_digital: { title: 'Digital clock', icon: 'calendar-clock', every: 1000, render: renderDigitalClock },
  clock_analog: { title: 'Analog clock', icon: 'calendar-clock', every: 1000, render: renderAnalogClock },
  weather: { title: 'Weather', icon: 'cloud-sun', every: 10 * 60000, render: renderWeather },
  calendar: { title: 'Calendar', icon: 'calendar-clock', every: 60000, render: renderCalendar },
  network: { title: 'Network traffic', icon: 'wifi', every: 2000, render: (el) => renderNetwork(el) },
  crypto: { title: 'Crypto', icon: 'activity', every: 120000, render: (el) => renderMarket(el, 'crypto') },
  stocks: { title: 'Stocks', icon: 'activity', every: 120000, render: (el) => renderMarket(el, 'stocks') },
  cctv: { title: 'Cameras (CCTV)', icon: 'camera', every: 0, render: renderCCTV },
  now_playing: { title: 'Now playing (TV)', icon: 'tv', every: 0, render: (el) => renderNowPlaying(el) },
  tv_mini: { title: 'TV (mini player)', icon: 'tv', every: 0, render: renderTVMini },
};

const _timers = [];
function mountWidgets(layout, leftEl, rightEl, defaults = WIDGET_DEFAULTS) {
  _timers.splice(0).forEach(clearInterval);
  for (const [side, host] of [['left', leftEl], ['right', rightEl]]) {
    host.innerHTML = '';
    const list = (layout?.[side] ?? defaults[side]).filter(t => WIDGET_TYPES[t]);
    host.classList.toggle('hidden', !list.length);
    for (const t of list) {
      const el = document.createElement('div');
      el.className = 'widget';
      host.appendChild(el);
      const w = WIDGET_TYPES[t];
      const tick = () => { if (!document.hidden) w.render(el); };
      el.dataset.type = t;
      w.render(el);
      if (w.every) _timers.push(setInterval(tick, w.every));
    }
  }
}

// ---------- clocks ----------
const pad2 = (n) => String(n).padStart(2, '0');
function renderDigitalClock(el) {
  const d = new Date();
  el.className = 'widget clock-d';
  el.innerHTML = `<div class="cd-time">${pad2(d.getHours())}:${pad2(d.getMinutes())}<span>${pad2(d.getSeconds())}</span></div>
    <div class="cd-date">${d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div>`;
}
function renderAnalogClock(el) {
  const d = new Date(), s = d.getSeconds(), m = d.getMinutes() + s / 60, h = (d.getHours() % 12) + m / 60;
  if (!el.querySelector('svg.ca')) {
    let marks = '';
    for (let i = 0; i < 60; i++) {
      const a = i * 6 * Math.PI / 180, big = i % 5 === 0, r1 = big ? 40 : 43;
      marks += `<line x1="${50 + r1 * Math.sin(a)}" y1="${50 - r1 * Math.cos(a)}" x2="${50 + 46 * Math.sin(a)}" y2="${50 - 46 * Math.cos(a)}" class="${big ? 'mk big' : 'mk'}"/>`;
    }
    let nums = '';
    for (let i = 1; i <= 12; i++) {
      const a = i * 30 * Math.PI / 180;
      nums += `<text x="${50 + 33 * Math.sin(a)}" y="${50 - 33 * Math.cos(a) + 3.6}">${i}</text>`;
    }
    el.className = 'widget clock-a';
    el.innerHTML = `<svg class="ca" viewBox="0 0 100 100">${marks}${nums}
      <line class="hh" x1="50" y1="50" x2="50" y2="27"/><line class="mh" x1="50" y1="50" x2="50" y2="14"/>
      <line class="sh" x1="50" y1="58" x2="50" y2="10"/><circle cx="50" cy="50" r="2.2" class="cc"/><circle cx="50" cy="50" r="1" class="cs"/></svg>
      <div class="ca-date"></div>`;
  }
  const rot = (sel, deg) => el.querySelector(sel).setAttribute('transform', `rotate(${deg} 50 50)`);
  rot('.hh', h * 30); rot('.mh', m * 6); rot('.sh', s * 6);
  el.querySelector('.ca-date').textContent = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

// ---------- calendar (month / week with detections) ----------
let calView = localStorage.getItem('opencam.cal') || 'month';
async function renderCalendar(el) {
  const now = new Date(), y = now.getFullYear(), mo = now.getMonth(), today = now.getDate();
  const head = `<div class="cal-head"><span class="cal-m">${now.toLocaleDateString([], { month: 'long' }).toUpperCase()}</span>
    <div class="seg sm"><button data-v="month" class="${calView === 'month' ? 'on' : ''}">Month</button><button data-v="week" class="${calView === 'week' ? 'on' : ''}">Week</button></div></div>`;
  let body = '';
  const firstDow = (new Date(y, mo, 1).getDay() + 6) % 7;  // Monday first
  const dows = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  if (calView === 'month') {
    const days = new Date(y, mo + 1, 0).getDate();
    body = '<div class="cal-grid">' + dows.map(d => `<b>${d}</b>`).join('') + '<span></span>'.repeat(firstDow);
    for (let i = 1; i <= days; i++) body += `<span class="${i === today ? 'today' : ''}">${i}</span>`;
    body += '</div>';
  } else {
    let daily = {};
    try { daily = await (await fetch('/api/daily?days=7')).json(); } catch (e) {}
    const monday = new Date(y, mo, today - ((now.getDay() + 6) % 7));
    body = '<div class="cal-week">';
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday); d.setDate(monday.getDate() + i);
      const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const c = daily[key] || {}, n = Object.values(c).reduce((a, b) => a + b, 0);
      const isToday = d.toDateString() === now.toDateString();
      body += `<div class="${isToday ? 'today' : ''} ${d > now ? 'future' : ''}" title="${Object.entries(c).map(([k, v]) => `${k} ${v}`).join(', ') || 'No detections'}">
        <b>${dows[i]}</b><span>${d.getDate()}</span><i style="--h:${Math.min(100, n * 4)}%"></i><em>${d > now ? '' : n}</em></div>`;
    }
    body += '</div><div class="cal-note">Detections per day</div>';
  }
  el.className = 'widget cal';
  el.innerHTML = head + body;
  el.querySelectorAll('.cal-head [data-v]').forEach(b => b.onclick = () => {
    calView = b.dataset.v; localStorage.setItem('opencam.cal', calView); renderCalendar(el);
  });
}

// ---------- weather ----------
const WMO = (code, day) => {
  const d = day !== 0;
  if (code === 0) return ['Clear', d ? 'sun' : 'moon', 'clear'];
  if (code <= 2) return [code === 1 ? 'Mostly Clear' : 'Partly Cloudy', d ? 'cloud-sun' : 'cloud-moon', code === 1 ? 'clear' : 'cloudy'];
  if (code === 3) return ['Cloudy', 'cloud', 'cloudy'];
  if (code <= 48) return ['Fog', 'cloud-fog', 'cloudy'];
  if (code <= 57) return ['Drizzle', 'cloud-drizzle', 'rain'];
  if (code <= 67) return ['Rain', 'cloud-rain', 'rain'];
  if (code <= 77) return ['Snow', 'cloud-snow', 'snow'];
  if (code <= 82) return ['Showers', 'cloud-rain', 'rain'];
  if (code <= 86) return ['Snow Showers', 'cloud-snow', 'snow'];
  return ['Thunderstorms', 'cloud-lightning', 'rain'];
};
async function renderWeather(el) {
  let wx;
  try {
    const r = await fetch('/api/weather');
    wx = await r.json();
    if (!r.ok) throw new Error(wx.detail || 'unavailable');
  } catch (e) {
    el.className = 'widget wx cloudy';
    el.innerHTML = `<div class="wx-city">Weather</div><div class="wx-msg">Can't reach the weather service right now.</div>`;
    return;
  }
  if (!wx.configured) {
    el.className = 'widget wx clear';
    el.innerHTML = `<div class="wx-city">Weather</div><div class="wx-msg">Choose your location to see the forecast.</div>
      <a class="wx-set" href="/settings#weather">${icon('map-pin', 13)} Set location</a>`;
    return;
  }
  const d = wx.data, c = d.current, dl = d.daily, h = d.hourly;
  const [label, ic, kind] = WMO(c.weather_code, c.is_day);
  const T = (v) => Math.round(v) + '°', hm = (iso) => iso.slice(11, 16);
  const nowIdx = Math.max(0, h.time.findIndex(t => t.slice(0, 13) === c.time.slice(0, 13)));
  const hours = [];
  for (let i = 0; i < 6 && nowIdx + i < h.time.length; i++) {
    const j = nowIdx + i, [, hic] = WMO(h.weather_code[j], h.is_day[j]), p = h.precipitation_probability?.[j] ?? 0;
    hours.push(`<div class="wx-h"><span>${i ? hm(h.time[j]).slice(0, 2) : 'Now'}</span>${icon(hic, 18)}<span class="wx-p">${p >= 20 ? p + '%' : ''}</span><b>${T(h.temperature_2m[j])}</b></div>`);
  }
  el.className = `widget wx ${kind}${c.is_day ? '' : ' night'}`;
  el.innerHTML = `
    <div class="wx-top">
      <div><div class="wx-city">${esc(wx.name)} ${icon('navigation', 11)}</div><div class="wx-temp">${T(c.temperature_2m)}</div></div>
      <div class="wx-right">${icon(ic, 26)}<div class="wx-cond">${label}</div><div class="wx-hl">H:${T(dl.temperature_2m_max[0])} L:${T(dl.temperature_2m_min[0])}</div></div>
    </div>
    <div class="wx-hours">${hours.join('')}</div>
    <div class="wx-facts">
      <div><span>${icon('thermometer', 12)} Feels like</span><b>${T(c.apparent_temperature)}</b></div>
      <div><span>${icon('wind', 12)} Wind</span><b>${Math.round(c.wind_speed_10m)} km/h</b></div>
      <div><span>${icon('droplets', 12)} Humidity</span><b>${c.relative_humidity_2m}%</b></div>
      <div><span>${icon('umbrella', 12)} Rain today</span><b>${dl.precipitation_probability_max?.[0] ?? 0}%</b></div>
      <div><span>${icon('sunrise', 12)} Sunrise</span><b>${hm(dl.sunrise[0])}</b></div>
      <div><span>${icon('sunset', 12)} Sunset</span><b>${hm(dl.sunset[0])}</b></div>
    </div>`;
}

// ---------- network ----------
const fmtRate = (b) => b >= 1e6 ? [(b / 1e6).toFixed(b >= 1e8 ? 0 : 1), 'Mb/s'] : [(b / 1e3).toFixed(0), 'kb/s'];
function smoothPath(vals, max, W, H) {
  if (vals.length < 2) return '';
  const step = W / (vals.length - 1), pts = vals.map((v, i) => [i * step, H - (v / max) * (H - 4) - 2]);
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
    d += ` C${cx.toFixed(1)},${y0.toFixed(1)} ${cx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}
async function renderNetwork(el) {
  let n;
  try { n = await (await fetch('/api/network')).json(); } catch (e) { return; }
  const s = n.samples.slice(-120), rx = s.map(x => x[1]), tx = s.map(x => x[2]);
  const max = Math.max(1e5, ...rx, ...tx) * 1.15, W = 260, H = 64;
  const rxL = smoothPath(rx, max, W, H), txL = smoothPath(tx, max, W, H);
  const [rv, ru] = fmtRate(n.rx_bps), [tv, tu] = fmtRate(n.tx_bps);
  const live = (typeof cams !== 'undefined') ? cams.filter(c => c.online).length : 0;
  el.className = 'widget net';
  el.innerHTML = `
    <div class="w-title">${icon('wifi', 13)} Network</div>
    <div class="net-nums">
      <div><span class="net-k rx">${icon('arrow-down', 12)} Down</span><b>${rv}</b><i>${ru}</i></div>
      <div><span class="net-k tx">${icon('arrow-up', 12)} Up</span><b>${tv}</b><i>${tu}</i></div>
    </div>
    <svg class="net-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs><linearGradient id="rxg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a84ff" stop-opacity=".35"/><stop offset="1" stop-color="#0a84ff" stop-opacity="0"/></linearGradient></defs>
      ${rxL ? `<path d="${rxL} L${W},${H} L0,${H} Z" fill="url(#rxg)"/><path d="${rxL}" fill="none" stroke="#0a84ff" stroke-width="1.8"/>` : ''}
      ${txL ? `<path d="${txL}" fill="none" stroke="#ff9f0a" stroke-width="1.5"/>` : ''}
    </svg>
    <div class="net-foot"><span>Last 2 min</span><span>${n.ip ? esc(n.ip) + ' · ' : ''}${live} cam${live === 1 ? '' : 's'} live</span></div>`;
}

// ---------- crypto / stocks (Apple Stocks look) ----------
let _markets = null, _marketsAt = 0;
async function marketData() {
  if (!_markets || Date.now() - _marketsAt > 110000) {
    try { _markets = await (await fetch('/api/markets')).json(); _marketsAt = Date.now(); } catch (e) {}
  }
  return _markets || { crypto: [], stocks: [] };
}
function spark(vals, up) {
  if (vals.length < 2) return '';
  const min = Math.min(...vals), max = Math.max(...vals), W = 60, H = 24, span = (max - min) || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * W).toFixed(1)},${(H - 2 - (v - min) / span * (H - 4)).toFixed(1)}`).join(' ');
  return `<svg class="mk-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${up ? '#30d158' : '#ff453a'}" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
}
const money = (v, cur) => {
  const digits = v >= 1000 ? 0 : v >= 1 ? 2 : 4;
  try { return new Intl.NumberFormat([], { style: 'currency', currency: cur || 'USD', maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v); }
  catch (e) { return v.toFixed(digits); }
};
async function renderMarket(el, kind) {
  const data = await marketData(), rows = data[kind] || [];
  el.className = 'widget mk';
  el.innerHTML = `<div class="w-title">${icon('activity', 13)} ${kind === 'crypto' ? 'Crypto' : 'Stocks'}</div>` +
    (rows.length ? rows.map(r => {
      const up = r.change >= 0;
      return `<div class="mk-row"><div class="mk-n"><b>${esc(r.symbol)}</b><span>${esc(r.name)}</span></div>${spark(r.spark, up)}
        <div class="mk-p"><b>${money(r.price, r.currency)}</b><span class="${up ? 'up' : 'down'}">${up ? '+' : ''}${r.change.toFixed(2)}%</span></div></div>`;
    }).join('') : `<div class="hint" style="padding:8px 0">${data[kind + '_error'] ? 'Prices unavailable right now.' : 'Pick symbols in Settings → Widgets.'}</div>`);
}

// Boxes / Zones switches from the live page apply to every camera picture.
function camOverlayQS() {
  const v = Object.assign({ boxes: true, zones: true }, JSON.parse(localStorage.getItem('opencam.view') || '{}'));
  return `boxes=${+v.boxes}&zones=${+v.zones}`;
}
// ---------- CCTV (1, 2 or 4 cameras) ----------
// Pages can set CCTV_CLICK = (camId) => … ; the TV page swaps the camera into the big player.
let CCTV_CLICK = null;
async function renderCCTV(el) {
  let cams = [];
  try { cams = (await (await fetch('/api/status')).json()).cameras; } catch (e) {}
  const c = WIDGET_CFG.cctv || {}, count = Number(c.count || 2);
  const pick = (c.cameras && c.cameras.length ? c.cameras.map(id => cams.find(x => x.id === id)).filter(Boolean) : cams).slice(0, count);
  el.className = 'widget cctv';
  el.innerHTML = `<div class="w-title">${icon('camera', 13)} Cameras</div><div class="cctv-grid n${pick.length}"></div>`;
  const grid = el.querySelector('.cctv-grid');
  if (!pick.length) { grid.innerHTML = '<div class="hint">No cameras online.</div>'; return; }
  for (const cam of pick) {
    const t = document.createElement('button');
    t.className = 'cctv-tile';
    // Snapshots refreshed each second, not MJPEG: browsers allow only ~6 open connections per server.
    t.innerHTML = `<img data-cam="${esc(cam.id)}" src="/api/snapshot/${encodeURIComponent(cam.id)}?raw=0&${camOverlayQS()}&t=${Date.now()}" alt=""><span class="glass"><span class="dot ${cam.online ? 'on' : ''}"></span>${esc(cam.name)}</span>`;
    const im = t.querySelector('img');
    im.onerror = () => { if (!t.querySelector('.cctv-off')) t.insertAdjacentHTML('afterbegin', `<div class="cctv-off">${icon('video-off', 20)}<span>Offline</span></div>`); im.style.visibility = 'hidden'; };
    im.onload = () => { t.querySelector('.cctv-off')?.remove(); im.style.visibility = ''; };
    t.onclick = () => CCTV_CLICK ? CCTV_CLICK(cam.id, cam.name) : (location.href = '/');
    grid.appendChild(t);
  }
  clearInterval(el._cctvTimer);
  el._cctvTimer = setInterval(() => {
    if (document.hidden || !el.isConnected) return;
    el.querySelectorAll('img[data-cam]').forEach(img => {
      const next = new Image();
      next.onload = () => { img.src = next.src; };
      next.onerror = () => img.onerror && img.onerror();
      next.src = `/api/snapshot/${encodeURIComponent(img.dataset.cam)}?raw=0&${camOverlayQS()}&t=${Date.now()}`;
    });
  }, 1000);
}

// ---------- Now playing (TV page fills NOW_PLAYING) ----------
let NOW_PLAYING = null;
function renderNowPlaying(el) {
  el = el || document.querySelector('.widget[data-type="now_playing"]');
  if (!el) return;
  el.className = 'widget np';
  const ch = NOW_PLAYING;
  if (!ch) {
    el.innerHTML = `<div class="w-title">${icon('tv', 13)} Now playing</div><div class="hint" style="margin-top:10px">${location.pathname === '/tv' ? 'Pick a channel.' : '<a href="/tv">Open TV</a>'}</div>`;
    return;
  }
  el.innerHTML = `<div class="w-title">${icon('tv', 13)} Now playing</div>
    <div class="np-main">${ch.logo ? `<img src="${esc(ch.logo)}" alt="" referrerpolicy="no-referrer">` : `<div class="np-ph">${esc((ch.custom_name || ch.name).slice(0, 2))}</div>`}
      <div><b>${esc(ch.custom_name || ch.name)}</b><span>${[ch.country, (ch.categories || '').split(',')[0], ch.quality].filter(Boolean).map(esc).join(' · ')}</span></div></div>
    <div class="np-state"><span class="dot ${ch._playing ? 'on' : ''}"></span>${ch._playing ? 'Live' : (ch._error ? esc(ch._error) : 'Connecting…')}</div>`;
}

// ---------- shared TV state: the TV page and the mini player mirror each other ----------
const TVSTATE = {
  get() { try { return Object.assign({ id: localStorage.getItem('opencam.tv.last'), muted: false, paused: false, volume: 1 },
    JSON.parse(localStorage.getItem('opencam.tv.state') || '{}')); } catch (e) { return { muted: false, paused: false, volume: 1 }; } },
  set(patch) { const s = { ...this.get(), ...patch }; localStorage.setItem('opencam.tv.state', JSON.stringify(s)); if (patch.id) localStorage.setItem('opencam.tv.last', patch.id); },
  bind(v) {  // keep state in sync with a <video>; user actions only (not autoplay fallbacks)
    v.addEventListener('volumechange', () => { if (!v._autoMuted) TVSTATE.set({ muted: v.muted, volume: v.volume }); });
  },
  // Start with the saved sound setting; if the browser blocks sound, play muted and offer one tap.
  start(v, onBlocked) {
    const st = this.get();
    v.volume = st.volume ?? 1; v.muted = !!st.muted;
    if (st.paused) return Promise.resolve();
    return v.play().catch(() => { v._autoMuted = true; v.muted = true; return v.play().then(() => onBlocked && onBlocked()).catch(() => onBlocked && onBlocked(true)); });
  },
};

// ---------- TV mini player (for the live cameras page) ----------
// Plays the last TV channel muted; arrows switch through favourites (or working channels).
async function renderTVMini(el) {
  el.className = 'widget tvmini';
  el.innerHTML = `<div class="w-title">${icon('tv', 13)} TV<a class="tvm-open" href="/tv" title="Open TV">Open ›</a></div>
    <div class="tvm-screen"><video playsinline></video><div class="tvm-msg">Loading…</div><button class="tvm-sound hidden">${icon('volume-2', 13)} Tap for sound</button></div>
    <div class="tvm-bar"><button data-k="prev" title="Previous channel">${icon('skip-back', 15)}</button>
      <button data-k="play" title="Play / pause">${icon('pause', 15)}</button>
      <button data-k="next" title="Next channel">${icon('skip-forward', 15)}</button>
      <span class="tvm-name"></span>
      <button data-k="mute" title="Sound on / off">${icon('volume-x', 15)}</button></div>`;
  const v = el.querySelector('video'), msg = el.querySelector('.tvm-msg'), name = el.querySelector('.tvm-name');
  const B = (k) => el.querySelector(`[data-k="${k}"]`);
  let list = [], idx = 0, hlsM = null;
  try {
    const home = await (await fetch('/api/tv/home')).json();
    list = home.favourites.filter(c => !['dead', 'blocked', 'unsupported'].includes(c.status));
    if (!list.length) list = (await (await fetch('/api/tv/channels?status=ok&limit=40')).json()).channels;
  } catch (e) {}
  if (!list.length) { msg.innerHTML = 'No channels yet. <a href="/tv">Open TV</a>'; return; }
  // Mirror the TV page: same channel even if it's not in favourites.
  const last = TVSTATE.get().id;
  idx = list.findIndex(c => c.id === last);
  if (idx < 0 && last) {
    try { const r = await fetch(`/api/tv/channel/${last}`); if (r.ok) { list.unshift(await r.json()); idx = 0; } } catch (e) {}
  }
  idx = Math.max(0, idx);
  TVSTATE.bind(v);
  const soundBtn = el.querySelector('.tvm-sound');
  soundBtn.onclick = (e) => { e.stopPropagation(); v._autoMuted = false; v.muted = false; v.play().catch(() => {}); soundBtn.classList.add('hidden'); };
  const blocked = (fully) => { soundBtn.classList.remove('hidden'); if (fully) soundBtn.innerHTML = `${icon('play', 13)} Tap to play`; };
  const paint = () => {
    B('play').innerHTML = icon(v.paused ? 'play' : 'pause', 15);
    B('mute').innerHTML = icon(v.muted ? 'volume-x' : 'volume-2', 15);
  };
  async function load(ch) {
    name.textContent = ch.custom_name || ch.name; msg.textContent = 'Tuning in…'; msg.style.display = '';
    TVSTATE.set({ id: ch.id });
    if (hlsM) { hlsM.destroy(); hlsM = null; }
    const src = await (await fetch(`/api/tv/play/${ch.id}`)).json();
    const urls = src.needs_relay ? [src.relay] : [src.direct, src.relay];
    const attempt = (k) => {
      if (hlsM) { hlsM.destroy(); hlsM = null; }
      if (k >= urls.length) { msg.textContent = 'Channel unavailable'; return; }
      if (window.Hls && Hls.isSupported()) {
        hlsM = new Hls({ manifestLoadingTimeOut: 8000, capLevelToPlayerSize: true });
        hlsM.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) attempt(k + 1); });
        hlsM.on(Hls.Events.MANIFEST_PARSED, () => TVSTATE.start(v, blocked));
        hlsM.loadSource(urls[k]); hlsM.attachMedia(v);
      } else { v.src = urls[k]; v.onerror = () => attempt(k + 1); TVSTATE.start(v, blocked); }
    };
    attempt(0);
  }
  v.onplaying = () => { msg.style.display = 'none'; paint(); };
  v.onpause = paint; v.onvolumechange = paint;
  B('play').onclick = () => { const p = !v.paused; TVSTATE.set({ paused: p }); p ? v.pause() : v.play().catch(() => {}); };
  B('mute').onclick = () => { v._autoMuted = false; v.muted = !v.muted; soundBtn.classList.add('hidden'); v.play().catch(() => {}); };
  B('prev').onclick = () => { idx = (idx - 1 + list.length) % list.length; load(list[idx]); };
  B('next').onclick = () => { idx = (idx + 1) % list.length; load(list[idx]); };
  el.querySelector('.tvm-screen').ondblclick = () => location.href = '/tv';
  window.addEventListener('pagehide', () => { if (hlsM) hlsM.destroy(); });
  load(list[idx]);
}
