// OpenCam settings page
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const CLASSES = ['person', 'car', 'truck', 'bicycle', 'motorcycle', 'cat', 'dog', 'bird'];
const ZCOLORS = ['#ff5e1e', '#3ecf72', '#4da3ff', '#ffcc33', '#c77dff', '#ff6b9a'];
const BRANDS = {
  tapo: ['/stream1', '/stream2'],
  reolink: ['/h264Preview_01_main', '/h264Preview_01_sub'],
  hikvision: ['/Streaming/Channels/101', '/Streaming/Channels/102'],
  dahua: ['/cam/realmonitor?channel=1&subtype=0', '/cam/realmonitor?channel=1&subtype=1'],
};
let cfg = null, saved = '', openCam = null;

document.querySelectorAll('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon, 16)));
$('settings-btn').innerHTML = icon('settings', 18);
themeButton($('theme-btn'));
$('z-close').innerHTML = icon('x', 18);

function changed() {
  const dirty = JSON.stringify(cfg) !== saved;
  $('savebar').classList.toggle('hidden', !dirty);
  if (dirty) msg('Unsaved changes', '');
}
function msg(text, cls) { const m = $('save-msg'); m.textContent = text; m.className = cls || ''; }
function toast(text, cls) { $('savebar').classList.remove('hidden'); msg(text, cls); setTimeout(changed, 2500); }
const slug = (s) => (s || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
function host(url) { const m = /@([^/:?]+)/.exec(url || '') || /:\/\/([^/:?]+)/.exec(url || ''); return m ? m[1] : 'no address'; }

async function load() {
  const r = await (await fetch('/api/config')).json();
  cfg = r.config;
  for (const k of ['detection', 'recording', 'alerts', 'stationary', 'storage', 'weather', 'web', 'markets', 'tv', 'cctv']) cfg[k] ??= {};
  cfg.alerts.telegram ??= {}; cfg.cameras ??= [];
  saved = JSON.stringify(cfg);
  const env = r.env;
  $('secrets').textContent = env.CAM_PASS ? '' : 'The camera password is not set yet. Add it under Camera login below.';
  $('t-env').textContent = (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID)
    ? 'Telegram is connected.' : 'Telegram is not set up: add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to .env (see README).';
  render(); changed();
  buildNav(!!cfg.tv.enabled);
}

// ---------- small bindings ----------
function chips(el, selected, onChange, list = CLASSES) {
  const set = new Set(selected || []);
  el.innerHTML = '';
  for (const c of list) {
    const b = document.createElement('span');
    b.className = 'chip' + (set.has(c) ? ' on' : '');
    b.innerHTML = clsIcon(c, 13) + cap(c);
    b.onclick = () => { set.has(c) ? set.delete(c) : set.add(c); b.classList.toggle('on'); onChange([...set]); changed(); };
    el.appendChild(b);
  }
}
function num(id, obj, key, def) { const el = $(id); el.value = obj[key] ?? def; el.oninput = () => { obj[key] = Number(el.value); changed(); }; }
function sel(id, obj, key, def) { const el = $(id); el.value = obj[key] ?? def; el.onchange = () => { obj[key] = el.value; changed(); }; }
function sw(el, obj, key, def) { el.checked = obj[key] ?? def; el.onchange = () => { obj[key] = el.checked; changed(); }; }
function switchHtml(label) { return `<label class="switch"><input type="checkbox"><i></i>${label ? `<span>${label}</span>` : ''}</label>`; }

function render() {
  const d = cfg.detection, r = cfg.recording, t = cfg.alerts.telegram, s = cfg.stationary;
  chips($('d-classes'), d.classes ?? ['person', 'car', 'cat', 'dog'], v => d.classes = v);
  const sens = $('d-sens'), conf = d.confidence ?? 0.45;
  const pick = () => sens.querySelectorAll('button').forEach(b =>
    b.classList.toggle('on', Math.abs(Number(b.dataset.v) - (d.confidence ?? 0.45)) < 0.06));
  sens.querySelectorAll('button').forEach(b => b.onclick = () => { d.confidence = Number(b.dataset.v); pick(); changed(); });
  pick();
  chips($('r-classes'), r.trigger_classes ?? ['person'], v => r.trigger_classes = v);
  chips($('t-classes'), t.classes ?? ['person'], v => t.classes = v);
  chips($('t-away'), t.away_classes ?? [], v => t.away_classes = v);
  renderWeatherSettings();
  renderWidgetList();
  renderTV();
  const mk = cfg.markets;
  const list = (id, key, def) => { const el = $(id); el.value = (mk[key] ?? def).join(', ');
    el.oninput = () => { mk[key] = el.value.split(',').map(x => x.trim()).filter(Boolean); changed(); }; };
  list('mk-crypto', 'crypto', ['bitcoin', 'ethereum']); list('mk-stocks', 'stocks', ['AAPL', 'NVDA']);
  const cur = $('mk-cur'), paintCur = () => cur.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === (mk.currency || 'eur')));
  cur.querySelectorAll('button').forEach(b => b.onclick = () => { mk.currency = b.dataset.v; paintCur(); changed(); });
  paintCur();
  const lan = $('web-lan'); lan.checked = cfg.web.host === '0.0.0.0';
  lan.onchange = () => { cfg.web.host = lan.checked ? '0.0.0.0' : '127.0.0.1'; changed(); };
  sw($('s-enabled'), s, 'enabled', true);
  num('st-gb', cfg.storage, 'max_gb', 50); num('st-days', cfg.storage, 'max_days', 14);
  // advanced
  sel('d-model', d, 'model', 'yolo11n'); sel('d-backend', d, 'backend', 'auto');
  num('d-fps', d, 'fps', 4); num('r-clip', r, 'clip_seconds', 30); num('r-cool', r, 'cooldown_seconds', 10);
  num('t-cool', t, 'cooldown_seconds', 60); num('s-sec', s, 'seconds', 20);
  sw($('t-enabled'), t, 'enabled', true); sw($('r-enabled'), r, 'enabled', true);
  renderCams(); loadUsage();
}

// ---------- cameras ----------
function renderCams() {
  const box = $('cams'); box.innerHTML = '';
  if (!cfg.cameras.length) box.innerHTML = '<div class="empty">No cameras yet.</div>';
  cfg.cameras.forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'camrow';
    row.innerHTML = `${switchHtml()}
      <div class="info"><div class="t"></div><div class="s"></div></div>
      <button class="btn sm ghost" data-a="zones">${icon('shapes', 13)} Zones${c.zones?.length ? ' · ' + c.zones.length : ''}</button>
      <button class="btn sm" data-a="edit">${openCam === c.id ? 'Done' : 'Edit'}</button>`;
    row.querySelector('.t').textContent = c.name || c.id;
    row.querySelector('.s').textContent = host(c.main_url) + (c.enabled === false ? ' · off' : '') +
      (c.record === false ? ' · no recording' : '') + (c.alert === false ? ' · no alerts' : '');
    sw(row.querySelector('input'), c, 'enabled', true);
    row.querySelector('input').addEventListener('change', renderCams);
    const toggle = () => { openCam = openCam === c.id ? null : c.id; renderCams(); };
    row.querySelector('.info').onclick = toggle;
    row.querySelector('[data-a=edit]').onclick = toggle;
    row.querySelector('[data-a=zones]').onclick = () => openZones(c);
    box.appendChild(row);
    if (openCam === c.id) box.appendChild(camDetail(c, i));
  });
}

function camDetail(c, i) {
  const el = document.createElement('div');
  el.className = 'camdetail';
  el.innerHTML = `
    <div class="row"><div class="lbl">Name</div><div class="ctl"><input type="text" data-k="name"></div></div>
    <div class="row"><div class="lbl">Main stream <span class="hint">(recorded)</span></div><div class="ctl row" style="gap:8px;flex-wrap:nowrap">
      <input type="text" data-k="main_url"><button class="btn sm" data-test="main_url">Test</button></div></div>
    <div class="row"><div class="lbl">Sub stream <span class="hint">(live + detection)</span></div><div class="ctl row" style="gap:8px;flex-wrap:nowrap">
      <input type="text" data-k="sub_url"><button class="btn sm" data-test="sub_url">Test</button></div></div>
    <div class="row"><div class="lbl"></div><div class="ctl hint" data-status>Use <code>\${CAM_USER}</code> and <code>\${CAM_PASS}</code> so the password stays in .env.</div></div>
    <div class="row"><div class="lbl">On this camera</div><div class="ctl row" style="gap:18px">
      <span data-sw="record"></span><span data-sw="alert"></span></div></div>
    <div class="row"><div class="lbl">Only detect <span class="hint">(optional)</span></div><div class="ctl chips" data-chips></div></div>
    <div class="row"><div class="lbl"></div><div class="ctl"><button class="btn sm danger" data-a="del">Remove camera</button></div></div>`;
  el.querySelectorAll('[data-k]').forEach(inp => {
    inp.value = c[inp.dataset.k] ?? '';
    inp.oninput = () => { c[inp.dataset.k] = inp.value; changed(); };
  });
  for (const [k, label] of [['record', 'Record'], ['alert', 'Telegram alerts']]) {
    const span = el.querySelector(`[data-sw=${k}]`); span.innerHTML = switchHtml(label);
    sw(span.querySelector('input'), c, k, true);
  }
  chips(el.querySelector('[data-chips]'), c.classes || [], v => c.classes = v);
  el.querySelector('[data-a=del]').onclick = () => {
    if (confirm(`Remove "${c.name}"? Its recordings stay on disk.`)) { cfg.cameras.splice(i, 1); openCam = null; renderCams(); changed(); }
  };
  el.querySelectorAll('[data-test]').forEach(b => b.onclick = async () => {
    const f = b.dataset.test, st = el.querySelector('[data-status]');
    st.className = 'ctl hint'; st.textContent = 'Testing…'; b.disabled = true;
    try {
      const r = await (await fetch('/api/test-camera', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: c[f] || '', id: c.id, field: f }) })).json();
      st.className = 'ctl ' + (r.ok ? 'status-ok' : 'status-bad');
      st.textContent = r.ok ? `${f === 'main_url' ? 'Main' : 'Sub'} stream OK · ${r.width}×${r.height}` : 'No video. Check the address, user and password.';
    } catch (e) { st.className = 'ctl status-bad'; st.textContent = 'Test failed'; }
    b.disabled = false;
  });
  return el;
}

$('add-cam').onclick = () => {
  const name = prompt('Camera name', `Camera ${cfg.cameras.length + 1}`);
  if (!name) return;
  const ip = prompt('Camera IP address', '192.168.');
  if (!ip) return;
  const brand = (prompt('Brand: tapo, reolink, hikvision, dahua (or leave empty for Tapo)', 'tapo') || 'tapo').toLowerCase();
  const [m, s] = BRANDS[brand] || BRANDS.tapo;
  let id = slug(name) || `cam${cfg.cameras.length + 1}`;
  while (cfg.cameras.some(c => c.id === id)) id += '-2';
  const base = `rtsp://\${CAM_USER}:\${CAM_PASS}@${ip.trim()}:554`;
  cfg.cameras.push({ id, name, main_url: base + m, sub_url: base + s, enabled: true, record: true, alert: true, zones: [] });
  openCam = id; renderCams(); changed();
};

// ---------- weather ----------
function renderWeatherSettings() {
  const w = cfg.weather;
  sw($('w-enabled'), w, 'enabled', true);
  $('w-current').textContent = w.lat != null ? `Showing weather for ${w.label || w.name}` : 'No location set yet.';
  const units = $('w-units');
  const paint = () => units.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === (w.units || 'celsius')));
  units.querySelectorAll('button').forEach(b => b.onclick = () => { w.units = b.dataset.v; paint(); changed(); });
  paint();
}
let geoTimer = null;
$('w-search').oninput = () => {
  clearTimeout(geoTimer);
  const q = $('w-search').value.trim(), box = $('w-results');
  if (q.length < 2) { box.classList.add('hidden'); return; }
  geoTimer = setTimeout(async () => {
    try {
      const rows = await (await fetch('/api/geocode?q=' + encodeURIComponent(q))).json();
      box.innerHTML = '';
      for (const r of rows) {
        const b = document.createElement('button');
        b.innerHTML = icon('map-pin', 13) + ' ' + esc(r.label);
        b.onclick = () => {
          Object.assign(cfg.weather, { name: r.name, label: r.label, lat: r.lat, lon: r.lon });
          $('w-search').value = ''; box.classList.add('hidden'); renderWeatherSettings(); changed();
        };
        box.appendChild(b);
      }
      box.classList.toggle('hidden', !rows.length);
    } catch (e) { box.classList.add('hidden'); }
  }, 300);
};

// ---------- widgets ----------
function renderWidgetList(key = 'widgets', boxId = 'wlist', defaults = WIDGET_DEFAULTS) {
  cfg[key] ??= { left: [...defaults.left], right: [...defaults.right] };
  const W = cfg[key]; W.left ??= []; W.right ??= [];
  const again = () => renderWidgetList(key, boxId, defaults);
  // enabled first (left, then right, in order), then the disabled ones
  const enabled = [...W.left.map(t => [t, 'left']), ...W.right.map(t => [t, 'right'])].filter(([t]) => WIDGET_TYPES[t]);
  const off = Object.keys(WIDGET_TYPES).filter(t => !W.left.includes(t) && !W.right.includes(t)).map(t => [t, null]);
  const box = $(boxId); box.innerHTML = '';
  for (const [t, side] of [...enabled, ...off]) {
    const row = document.createElement('div');
    row.className = 'wrow' + (side ? '' : ' off');
    row.innerHTML = `<label class="switch"><input type="checkbox" ${side ? 'checked' : ''}><i></i></label>
      <div class="nm">${icon(WIDGET_TYPES[t].icon, 15)} ${WIDGET_TYPES[t].title}</div>
      ${side ? `<div class="seg"><button data-s="left" class="${side === 'left' ? 'on' : ''}">Left</button><button data-s="right" class="${side === 'right' ? 'on' : ''}">Right</button></div>
      <div class="ord"><button data-d="-1" title="Move up">↑</button><button data-d="1" title="Move down">↓</button></div>` : ''}`;
    const remove = () => { W.left = W.left.filter(x => x !== t); W.right = W.right.filter(x => x !== t); };
    row.querySelector('input').onchange = (e) => { remove(); if (e.target.checked) W.right.push(t); again(); changed(); };
    row.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { remove(); W[b.dataset.s].push(t); again(); changed(); });
    row.querySelectorAll('[data-d]').forEach(b => b.onclick = () => {
      const arr = W[side], i = arr.indexOf(t), j = i + Number(b.dataset.d);
      if (j < 0 || j >= arr.length) return;
      [arr[i], arr[j]] = [arr[j], arr[i]]; again(); changed();
    });
    box.appendChild(row);
  }
}

// ---------- logins ----------
async function loadSecrets() {
  const s = await (await fetch('/api/secrets')).json();
  $('sec-user').value = s.CAM_USER || '';
  for (const [id, k] of [['sec-pass', 'CAM_PASS'], ['sec-token', 'TELEGRAM_BOT_TOKEN'], ['sec-chat', 'TELEGRAM_CHAT_ID']]) {
    $(id).value = ''; $(id).placeholder = s.set[k] ? '•••••• saved' : 'not set';
  }
}
$('sec-save').onclick = async () => {
  const body = { CAM_USER: $('sec-user').value, CAM_PASS: $('sec-pass').value,
                 TELEGRAM_BOT_TOKEN: $('sec-token').value, TELEGRAM_CHAT_ID: $('sec-chat').value };
  $('sec-save').disabled = true;
  try {
    const r = await (await fetch('/api/secrets', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
    toast(r.changed?.length ? 'Logins saved, cameras restarting' : 'Nothing changed', 'ok');
    loadSecrets(); load();
  } catch (e) { toast('Could not save logins', 'bad'); }
  $('sec-save').disabled = false;
};
loadSecrets();

// ---------- TV ----------
function renderTV() {
  const t = cfg.tv;
  sw($('tv-enabled'), t, 'enabled', false);
  $('tv-enabled').addEventListener('change', () => $('tv-body').classList.toggle('hidden', !t.enabled));
  $('tv-body').classList.toggle('hidden', !t.enabled);
  sw($('tv-iptv'), t, 'iptv_org', true); sw($('tv-hide'), t, 'hide_broken', true);
  sw($('tv-auto'), t, 'auto_check', true); sw($('tv-popup'), t, 'popup', true);
  const c = $('tv-countries'); c.value = (t.countries ?? ['LV', 'UK', 'US']).join(', ');
  c.oninput = () => { t.countries = c.value.split(',').map(x => x.trim().toUpperCase()).filter(x => /^[A-Z]{2}$/.test(x)); changed(); };
  const p = $('tv-playlists'); p.value = (t.playlists || []).map(x => typeof x === 'string' ? x : x.url).join('\n');
  p.oninput = () => { t.playlists = p.value.split('\n').map(x => x.trim()).filter(x => /^https?:\/\//.test(x)); changed(); };
  // CCTV widget
  const cc = cfg.cctv, cnt = $('cctv-count');
  const paint = () => cnt.querySelectorAll('button').forEach(b => b.classList.toggle('on', Number(b.dataset.v) === Number(cc.count || 2)));
  cnt.querySelectorAll('button').forEach(b => b.onclick = () => { cc.count = Number(b.dataset.v); paint(); changed(); });
  paint();
  chips($('cctv-cams'), cc.cameras || [], v => cc.cameras = v, cfg.cameras.map(x => x.id));
  renderWidgetList('widgets_tv', 'wlist-tv', TV_WIDGET_DEFAULTS);
}

// ---------- storage ----------
const gb = (b) => b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.round(b / 1e6) + ' MB';
function showUsage(u) {
  $('usage-text').innerHTML = `<b>${gb(u.used_bytes)}</b> <span class="hint">used · ${u.recordings_count} clips (${gb(u.recordings_bytes)}), ${u.snapshots_count} snapshots (${gb(u.snapshots_bytes)})</span>`;
  $('usage-free').textContent = `${gb(u.disk_free_bytes)} free on disk`;
  $('usage-bar').style.width = u.max_gb ? Math.min(100, u.used_bytes / (u.max_gb * 1e9) * 100) + '%' : '0';
}
async function loadUsage() { try { showUsage(await (await fetch('/api/storage?fresh=1')).json()); } catch (e) {} }
$('cleanup').onclick = async () => {
  $('cleanup').disabled = true;
  const r = await (await fetch('/api/storage/cleanup', { method: 'POST' })).json();
  showUsage(r.usage); toast(`Cleanup removed ${r.deleted} file(s)`, 'ok');
  $('cleanup').disabled = false;
};

// ---------- save ----------
$('save').onclick = async () => {
  msg('Saving…', ''); $('save').disabled = true;
  try {
    const res = await fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || res.statusText);
    await load(); toast('Saved', 'ok');
  } catch (e) { msg(String(e.message || e), 'bad'); }
  $('save').disabled = false;
};
$('reset').onclick = () => { openCam = null; load(); };
window.addEventListener('beforeunload', (e) => { if (JSON.stringify(cfg) !== saved) { e.preventDefault(); e.returnValue = ''; } });

// ---------- zone editor ----------
let zcam = null, drawing = null;
const canvas = $('z-canvas'), ctx = canvas.getContext('2d'), zimg = $('z-img');

function openZones(cam) {
  zcam = cam; zcam.zones ??= []; drawing = null;
  $('z-title').textContent = `Zones · ${cam.name}`;
  $('zmodal').classList.remove('hidden');
  zimg.onload = () => { sizeCanvas(); drawZones(); };
  zimg.onerror = () => { zimg.alt = 'No live image yet. Save the camera first.'; sizeCanvas(); drawZones(); };
  zimg.src = `/api/snapshot/${encodeURIComponent(cam.id)}?raw=1&t=${Date.now()}`;
  zbuttons(); zlist();
}
function sizeCanvas() { const r = zimg.getBoundingClientRect(); canvas.width = r.width || 960; canvas.height = r.height || 540; }
window.addEventListener('resize', () => { if (zcam) { sizeCanvas(); drawZones(); } });
function drawPoly(pts, color, closed) {
  if (!pts.length) return;
  const W = canvas.width, H = canvas.height;
  ctx.beginPath();
  pts.forEach(([x, y], i) => i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H));
  if (closed) { ctx.closePath(); ctx.fillStyle = color + '33'; ctx.fill(); }
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
  pts.forEach(([x, y], i) => { ctx.beginPath(); ctx.arc(x * W, y * H, i === 0 && !closed ? 6 : 4, 0, 7); ctx.fillStyle = color; ctx.fill(); });
}
function drawZones() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  zcam.zones.forEach((z, i) => {
    drawPoly(z.points, ZCOLORS[i % ZCOLORS.length], true);
    const [x, y] = z.points[0];
    ctx.fillStyle = '#fff'; ctx.font = '13px -apple-system, sans-serif';
    ctx.fillText(z.name, x * canvas.width + 6, y * canvas.height + 16);
  });
  if (drawing) drawPoly(drawing.points, '#ffffff', false);
}
canvas.onclick = (e) => {
  if (!drawing) return;
  const r = canvas.getBoundingClientRect();
  const x = +((e.clientX - r.left) / r.width).toFixed(4), y = +((e.clientY - r.top) / r.height).toFixed(4);
  const p0 = drawing.points[0];
  if (p0 && drawing.points.length >= 3 && Math.hypot((x - p0[0]) * r.width, (y - p0[1]) * r.height) < 12) return finishZone();
  drawing.points.push([x, y]); zbuttons(); drawZones();
};
function finishZone() {
  if (!drawing || drawing.points.length < 3) return;
  zcam.zones.push(drawing); drawing = null; changed(); zbuttons(); zlist(); drawZones();
}
function zbuttons() {
  $('z-new').disabled = !!drawing;
  $('z-finish').disabled = !drawing || drawing.points.length < 3;
  $('z-undo').disabled = !drawing || !drawing.points.length;
}
$('z-new').onclick = () => {
  const name = prompt('Zone name', `zone${zcam.zones.length + 1}`);
  if (!name) return;
  drawing = { name, points: [], classes: ['person'] }; zbuttons();
};
$('z-finish').onclick = finishZone;
$('z-undo').onclick = () => { drawing.points.pop(); zbuttons(); drawZones(); };
$('z-close').onclick = () => { drawing = null; $('zmodal').classList.add('hidden'); renderCams(); };
function zlist() {
  const box = $('z-list'); box.innerHTML = '';
  if (!zcam.zones.length) box.innerHTML = '<p class="hint">No zones yet. Without zones, the whole picture is watched.</p>';
  zcam.zones.forEach((z, i) => {
    const row = document.createElement('div'); row.className = 'zrow';
    row.innerHTML = `<span class="swatch" style="background:${ZCOLORS[i % ZCOLORS.length]}"></span>
      <input type="text" value="${esc(z.name)}"><div class="chips"></div>
      <button class="btn sm ghost danger" style="margin-left:auto">Delete</button>`;
    row.querySelector('input').oninput = (e) => { z.name = e.target.value; changed(); drawZones(); };
    chips(row.querySelector('.chips'), z.classes || [], v => z.classes = v);
    row.querySelector('button').onclick = () => { zcam.zones.splice(i, 1); changed(); zlist(); drawZones(); };
    box.appendChild(row);
  });
}

load();
