// OpenCam settings page
const $ = (id) => document.getElementById(id);
const ZCOLORS = ['#ff5e1e', '#3ecf72', '#4da3ff', '#ffcc33', '#c77dff', '#ff6b9a'];
let cfg = null, classes = [], dirty = false;

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function markDirty() { dirty = true; msg('Unsaved changes', ''); }
function msg(text, cls) { const m = $('save-msg'); m.textContent = text; m.className = cls || ''; }

function slug(s) { return (s || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 32); }

async function load() {
  const r = await (await fetch('/api/config')).json();
  cfg = r.config; classes = r.classes;
  cfg.detection ??= {}; cfg.recording ??= {}; cfg.stationary ??= {}; cfg.storage ??= {}; cfg.alerts ??= {}; cfg.alerts.telegram ??= {};
  cfg.cameras ??= [];
  const env = r.env, miss = [];
  if (!env.CAM_PASS) miss.push('CAM_PASS');
  $('secrets').textContent = miss.length ? `Missing in .env: ${miss.join(', ')}` : '';
  $('t-env').textContent = (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID)
    ? 'Bot token and chat ID are set in .env.'
    : 'Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in .env to enable alerts (see README).';
  render(); dirty = false; msg('', '');
  try { const s = await (await fetch('/api/status')).json(); $('meta').textContent = `${s.info.backend} · ${s.info.model}`; } catch (e) {}
}

function checks(el, selected, onChange) {
  const set = new Set(selected || []);
  el.innerHTML = '';
  for (const c of classes) {
    const l = document.createElement('label');
    l.className = set.has(c) ? 'on' : '';
    l.innerHTML = `<input type="checkbox" ${set.has(c) ? 'checked' : ''}> ${esc(c)}`;
    l.querySelector('input').onchange = (e) => {
      e.target.checked ? set.add(c) : set.delete(c);
      l.className = e.target.checked ? 'on' : '';
      onChange([...set]); markDirty();
    };
    el.appendChild(l);
  }
}

function bindNum(id, obj, key, def) {
  const el = $(id); el.value = obj[key] ?? def;
  el.oninput = () => { obj[key] = Number(el.value); markDirty(); };
}
function bindSel(id, obj, key, def) {
  const el = $(id); el.value = obj[key] ?? def;
  el.onchange = () => { obj[key] = el.value; markDirty(); };
}
function bindChk(id, obj, key, def) {
  const el = $(id); el.checked = obj[key] ?? def;
  el.onchange = () => { obj[key] = el.checked; markDirty(); };
}

function render() {
  const d = cfg.detection, r = cfg.recording, t = cfg.alerts.telegram;
  bindSel('d-model', d, 'model', 'yolo11n');
  bindSel('d-backend', d, 'backend', 'auto');
  const conf = $('d-conf'); conf.value = d.confidence ?? 0.45; $('d-conf-v').textContent = conf.value;
  conf.oninput = () => { d.confidence = Number(conf.value); $('d-conf-v').textContent = conf.value; markDirty(); };
  bindNum('d-fps', d, 'fps', 4);
  checks($('d-classes'), d.classes ?? ['person', 'car', 'cat', 'dog'], v => d.classes = v);
  bindChk('r-enabled', r, 'enabled', true);
  bindNum('r-clip', r, 'clip_seconds', 30);
  bindNum('r-cool', r, 'cooldown_seconds', 10);
  checks($('r-classes'), r.trigger_classes ?? ['person'], v => r.trigger_classes = v);
  bindChk('t-enabled', t, 'enabled', true);
  bindNum('t-cool', t, 'cooldown_seconds', 60);
  checks($('t-classes'), t.classes ?? ['person'], v => t.classes = v);
  const st = cfg.stationary;
  bindChk('s-enabled', st, 'enabled', true);
  bindNum('s-sec', st, 'seconds', 20);
  checks($('s-classes'), st.classes ?? [], v => st.classes = v);
  bindNum('st-gb', cfg.storage, 'max_gb', 50);
  bindNum('st-days', cfg.storage, 'max_days', 14);
  renderCams();
  loadUsage();
}

function gb(b) { return b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : Math.round(b / 1e6) + ' MB'; }
function showUsage(u) {
  $('usage').innerHTML = [
    ['Recordings', `${gb(u.recordings_bytes)} · ${u.recordings_count} clips`],
    ['Snapshots', `${gb(u.snapshots_bytes)} · ${u.snapshots_count}`],
    ['Total', gb(u.used_bytes) + (u.max_gb ? ` of ${u.max_gb} GB` : '')],
    ['Disk free', gb(u.disk_free_bytes)],
  ].map(([k, v]) => `<div class="stat"><span>${k}</span><b style="font-size:14px">${v}</b></div>`).join('');
  $('usage-bar').style.width = u.max_gb ? Math.min(100, u.used_bytes / (u.max_gb * 1e9) * 100) + '%' : '0';
}
async function loadUsage() { try { showUsage(await (await fetch('/api/storage?fresh=1')).json()); } catch (e) {} }
$('cleanup').onclick = async () => {
  $('cleanup').disabled = true;
  const r = await (await fetch('/api/storage/cleanup', { method: 'POST' })).json();
  showUsage(r.usage); msg(`Cleanup removed ${r.deleted} file(s). Uses the saved limits.`, 'ok');
  $('cleanup').disabled = false;
};

function renderCams() {
  const box = $('cams'); box.innerHTML = '';
  if (!cfg.cameras.length) box.innerHTML = '<div class="empty">No cameras yet.</div>';
  cfg.cameras.forEach((c, i) => {
    const el = document.createElement('div');
    el.className = 'camcard';
    const nz = (c.zones || []).length;
    el.innerHTML = `
      <div class="row">
        <label class="toggle"><input type="checkbox" data-k="enabled"> On</label>
        <input type="text" data-k="name" placeholder="Name" style="max-width:220px">
        <span class="status">id: <code>${esc(c.id)}</code></span>
        <span style="margin-left:auto"></span>
        <button class="btn small" data-a="zones">Zones (${nz})</button>
        <button class="btn small danger" data-a="del">Remove</button>
      </div>
      <div class="grid2">
        <span class="status">Main stream</span>
        <div class="row"><input type="text" data-k="main_url" style="flex:1"><button class="btn small" data-a="test" data-f="main_url">Test</button><span class="status" data-s="main_url"></span></div>
        <span class="status">Sub stream</span>
        <div class="row"><input type="text" data-k="sub_url" style="flex:1"><button class="btn small" data-a="test" data-f="sub_url">Test</button><span class="status" data-s="sub_url"></span></div>
      </div>
      <div class="row">
        <label class="toggle"><input type="checkbox" data-k="record"> Record</label>
        <label class="toggle"><input type="checkbox" data-k="alert"> Telegram alerts</label>
      </div>
      <div class="field-label" style="margin-top:10px">Objects for this camera <span class="hint">(none ticked = use global Detection list)</span></div>
      <div class="checks" data-c="classes"></div>`;
    el.querySelectorAll('[data-k]').forEach(inp => {
      const k = inp.dataset.k;
      if (inp.type === 'checkbox') { inp.checked = c[k] ?? true; inp.onchange = () => { c[k] = inp.checked; markDirty(); }; }
      else { inp.value = c[k] ?? ''; inp.oninput = () => { c[k] = inp.value; markDirty(); }; }
    });
    el.querySelector('[data-a=del]').onclick = () => {
      if (confirm(`Remove camera "${c.name}"? Recordings stay on disk.`)) { cfg.cameras.splice(i, 1); renderCams(); markDirty(); }
    };
    el.querySelector('[data-a=zones]').onclick = () => openZones(c);
    checks(el.querySelector('[data-c=classes]'), c.classes || [], v => c.classes = v);
    el.querySelectorAll('[data-a=test]').forEach(b => b.onclick = async () => {
      const f = b.dataset.f, s = el.querySelector(`[data-s=${f}]`);
      s.className = 'status'; s.textContent = 'Testing…'; b.disabled = true;
      try {
        const r = await (await fetch('/api/test-camera', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: c[f] || '', id: c.id, field: f }) })).json();
        s.className = 'status ' + (r.ok ? 'ok' : 'bad');
        s.textContent = r.ok ? `✓ ${r.width}×${r.height}` : '✗ No video';
      } catch (e) { s.className = 'status bad'; s.textContent = '✗ Error'; }
      b.disabled = false;
    });
    box.appendChild(el);
  });
}

$('add-cam').onclick = () => {
  const name = prompt('Camera name', `Camera ${cfg.cameras.length + 1}`);
  if (!name) return;
  let id = slug(name) || `cam${cfg.cameras.length + 1}`;
  while (cfg.cameras.some(c => c.id === id)) id += '-2';
  const ip = prompt('Camera IP address (optional, fills in a Tapo-style URL)', '');
  const base = ip ? `rtsp://\${CAM_USER}:\${CAM_PASS}@${ip}:554` : 'rtsp://${CAM_USER}:${CAM_PASS}@';
  cfg.cameras.push({ id, name, main_url: ip ? `${base}/stream1` : base, sub_url: ip ? `${base}/stream2` : '',
                     enabled: true, record: true, alert: true, zones: [] });
  renderCams(); markDirty();
};

$('save').onclick = async () => {
  msg('Saving and restarting cameras…', ''); $('save').disabled = true;
  try {
    const res = await fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || res.statusText);
    await load(); msg('Saved and applied ✓', 'ok');
  } catch (e) { msg(String(e.message || e), 'bad'); }
  $('save').disabled = false;
};
$('reset').onclick = () => load();
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

// ---------- Zone editor ----------
let zcam = null, drawing = null;
const canvas = $('z-canvas'), ctx = canvas.getContext('2d'), zimg = $('z-img');

function openZones(cam) {
  zcam = cam; zcam.zones ??= []; drawing = null;
  $('z-title').textContent = `Zones · ${cam.name}`;
  $('zmodal').classList.remove('hidden');
  zimg.onload = () => { sizeCanvas(); drawZones(); };
  zimg.onerror = () => { zimg.alt = 'No live image (save the camera first, then reopen).'; sizeCanvas(); drawZones(); };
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
    const col = ZCOLORS[i % ZCOLORS.length];
    drawPoly(z.points, col, true);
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
  zcam.zones.push(drawing); drawing = null; markDirty(); zbuttons(); zlist(); drawZones();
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
  if (!zcam.zones.length) box.innerHTML = '<p class="hint">No zones. Without zones, the whole frame is watched.</p>';
  zcam.zones.forEach((z, i) => {
    const row = document.createElement('div'); row.className = 'zrow';
    row.innerHTML = `<span class="swatch" style="background:${ZCOLORS[i % ZCOLORS.length]}"></span>
      <input type="text" value="${esc(z.name)}"><div class="checks"></div>
      <button class="btn small danger" style="margin-left:auto">Delete</button>`;
    row.querySelector('input').oninput = (e) => { z.name = e.target.value; markDirty(); drawZones(); };
    checks(row.querySelector('.checks'), z.classes?.length ? z.classes : [], v => z.classes = v);
    row.querySelector('button').onclick = () => { zcam.zones.splice(i, 1); markDirty(); zlist(); drawZones(); };
    box.appendChild(row);
  });
}

load();
