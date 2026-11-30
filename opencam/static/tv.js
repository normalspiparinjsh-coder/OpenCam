// OpenCam TV page: Apple TV-style rails, HLS player (direct, then via OpenCam's relay), channel manager.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const api = async (url, opts = {}) => {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
  return r.json();
};
const COUNTRY = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' });
const countryName = (c) => { try { return c === 'UK' ? COUNTRY.of('GB') : COUNTRY.of(c); } catch (e) { return c; } };
const title = (ch) => ch.custom_name || ch.name;
const BAD = ['dead', 'blocked', 'unsupported'];

let cfg = {}, tvcfg = {}, rails = [], current = null, currentRail = null, hls = null;

// ---------- header ----------
$('settings-btn').innerHTML = icon('settings', 18);
$('tvfull').innerHTML = icon('maximize', 16);
$('browse').innerHTML = icon('search', 14) + ' Channels';
themeButton($('theme-btn'));
$('tvfull').onclick = () => toggleFull();
function toggleFull() { document.fullscreenElement ? document.exitFullscreen() : $('player').requestFullscreen(); }

// ---------- rails ----------
function dedupe(list) {
  const seen = new Map();
  for (const ch of list) {
    const k = title(ch).toLowerCase() + '|' + (ch.country || '');
    const prev = seen.get(k);
    if (!prev || (prev.status !== 'ok' && ch.status === 'ok')) seen.set(k, ch);
  }
  return [...seen.values()];
}
async function loadRails() {
  const home = await api('/api/tv/home');
  rails = [];
  if (home.favourites.length) rails.push({ title: 'Favourites', icon: 'sun', channels: home.favourites, kind: 'fav' });
  for (const f of home.folders) if (f.channels.length) rails.push({ title: f.name, channels: f.channels, kind: 'folder', id: f.id });
  for (const c of (tvcfg.countries || ['LV', 'UK', 'US'])) {
    const r = await api(`/api/tv/channels?country=${encodeURIComponent(c)}&limit=80`);
    const list = dedupe(r.channels.filter(ch => !BAD.includes(ch.status)));
    if (list.length) rails.push({ title: countryName(c), channels: list.slice(0, 40), kind: 'country', country: c });
  }
  renderRails();
  if (!home.facets.imported_at) {
    $('msg').innerHTML = `${icon('tv', 34)}<div>Loading the channel list for the first time…</div>`;
    await api('/api/tv/import', { method: 'POST' });
    api('/api/tv/check', { method: 'POST', body: {} });
    return loadRails();
  }
  if (!current) {
    const last = TVSTATE.get().id;
    const all = rails.flatMap(r => r.channels.map(ch => [ch, r]));
    let hit = all.find(([ch]) => ch.id === last);
    if (!hit && last) {  // the mini player may have tuned to a channel outside the rails
      try { const ch = await api(`/api/tv/channel/${last}`); hit = [ch, { channels: [ch] }]; } catch (e) {}
    }
    hit = hit || all.find(([ch]) => ch.status === 'ok') || all[0];
    if (hit) play(hit[0], hit[1], { quiet: true, resume: true });
    else $('msg').innerHTML = `${icon('tv', 34)}<div>No working channels yet.</div><small>Open Channels to browse, or wait for the link check to finish.</small>`;
  }
}
function card(ch, rail, i) {
  const b = document.createElement('button');
  b.className = 'ch' + (current && current.id === ch.id ? ' playing' : '');
  const st = ch.status === 'ok' ? 'ok' : BAD.includes(ch.status) ? 'bad' : 'unknown';
  b.innerHTML = `<div class="art">${ch.logo ? `<img src="${esc(ch.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ph">${esc(title(ch).slice(0, 2))}</span>`}
    <span class="st ${st}" title="${esc(ch.status)}"></span>${ch.favourite ? '<span class="fav">★</span>' : ''}</div><div class="nm">${esc(title(ch))}</div>`;
  const img = b.querySelector('img');
  if (img) img.onerror = () => { img.replaceWith(Object.assign(document.createElement('span'), { className: 'ph', textContent: title(ch).slice(0, 2) })); };
  b.onclick = () => play(ch, rail);
  b.dataset.id = ch.id; b.dataset.rail = rails.indexOf(rail); b.dataset.i = i;
  return b;
}
function renderRails() {
  const box = $('rails'); box.innerHTML = '';
  rails.forEach((r) => {
    box.insertAdjacentHTML('beforeend', `<div class="rail-head">${esc(r.title)} <span class="hint">${r.channels.length}</span></div>`);
    const row = document.createElement('div'); row.className = 'rail';
    r.channels.forEach((ch, i) => row.appendChild(card(ch, r, i)));
    const more = document.createElement('button');
    more.className = 'ch more';
    more.innerHTML = `<div class="art">${icon('search', 20)}<span>Browse all</span></div><div class="nm">&nbsp;</div>`;
    more.onclick = () => openManager(r.kind === 'country' ? { country: r.country } : r.kind === 'folder' ? { folder: r.id } : { view: 'fav' });
    row.appendChild(more);
    box.appendChild(row);
  });
  if (!rails.length) box.innerHTML = '<div class="hint" style="padding:12px">No channels to show yet. Open <b>Channels</b> to browse and add favourites.</div>';
}

// ---------- player ----------
function osd(ch, ms = 4000) {
  const o = $('osd');
  o.innerHTML = `${ch.logo ? `<img src="${esc(ch.logo)}" alt="" referrerpolicy="no-referrer">` : `<div class="ph">${esc(title(ch).slice(0, 2))}</div>`}
    <div><b>${esc(title(ch))}</b><span>${[countryName(ch.country || ''), (ch.categories || '').split(',')[0], ch.quality].filter(Boolean).map(esc).join(' · ')}</span></div>`;
  o.classList.remove('hide');
  clearTimeout(o._t); o._t = setTimeout(() => o.classList.add('hide'), ms);
}
async function play(ch, rail, { quiet = false, resume = false } = {}) {
  backToTV(); userPaused = resume ? !!TVSTATE.get().paused : false;
  current = { ...ch, _playing: false, _error: null }; currentRail = rail;
  NOW_PLAYING = current; renderNowPlaying(); paintCtrl();
  TVSTATE.set(resume ? { id: ch.id } : { id: ch.id, paused: false });
  document.querySelectorAll('.ch.playing').forEach(e => e.classList.remove('playing'));
  document.querySelectorAll(`.ch[data-id="${ch.id}"]`).forEach(e => e.classList.add('playing'));
  $('backdrop').style.backgroundImage = ch.logo ? `url("${ch.logo}")` : 'none';
  $('msg').innerHTML = `<div class="hint">Tuning in…</div>`;
  osd(ch, quiet ? 2500 : 4000);
  const src = await api(`/api/tv/play/${ch.id}`);
  const order = src.needs_relay ? [src.relay] : [src.direct, src.relay];
  tryPlay(ch, order, 0);
}
// Browsers may refuse to start video with sound without a click (Safari especially).
// Try with sound, then muted, then show a big play button.
let userPaused = false;
function startVideo() {
  const v = $('video');
  if (TVSTATE.get().paused) { userPaused = true; paintCtrl(); return Promise.resolve(); }
  return TVSTATE.start(v, (fully) => {
    if (!fully) return tvToast('Your browser started this muted: press M or the speaker for sound');
    $('msg').innerHTML = `<button class="btn primary" id="tap-play">${icon('play', 16)} Play ${esc(current ? title(current) : '')}</button>`;
    $('tap-play').onclick = () => { $('msg').innerHTML = ''; v._autoMuted = false; v.muted = false; v.play().catch(() => {}); };
  });
}
function tryPlay(ch, urls, k) {
  const v = $('video');
  if (hls) { hls.destroy(); hls = null; }
  if (k >= urls.length) return failed(ch);
  const url = urls[k];
  const ok = () => { if (current?.id !== ch.id) return; $('msg').innerHTML = ''; current._playing = true; renderNowPlaying(); };
  const next = () => { if (current?.id === ch.id) tryPlay(ch, urls, k + 1); };
  v.onplaying = ok;
  if (window.Hls && Hls.isSupported()) {
    hls = new Hls({ manifestLoadingTimeOut: 8000, levelLoadingTimeOut: 8000, fragLoadingTimeOut: 15000 });
    let fatal = 0;
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (++fatal === 1 && d.type === Hls.ErrorTypes.MEDIA_ERROR) return hls.recoverMediaError();
      next();
    });
    hls.loadSource(url); hls.attachMedia(v);
    hls.on(Hls.Events.MANIFEST_PARSED, () => startVideo());
  } else {
    v.src = url; v.onerror = next;
    startVideo();
  }
  clearTimeout(v._t);
  v._t = setTimeout(() => { if (current?.id === ch.id && !current._playing) next(); }, 15000);
}
async function failed(ch) {
  current._error = 'Unavailable'; renderNowPlaying();
  $('msg').innerHTML = `${icon('video-off', 34)}<div>${esc(title(ch))} isn't playing right now.</div><small>Checking the link…</small>`;
  try {
    const r = await api(`/api/tv/channels/${ch.id}/check`, { method: 'POST' });
    $('msg').querySelector('small').textContent = r.status === 'ok'
      ? 'The link answers, but your browser could not play it. Try again later.'
      : `Marked as ${r.status}${r.reason ? ' (' + r.reason + ')' : ''}. It is hidden from your lists until it works again.`;
  } catch (e) {}
}
function step(d) {
  if (!currentRail) return;
  const list = currentRail.channels, i = list.findIndex(c => c.id === current?.id);
  const ch = list[(i + d + list.length) % list.length];
  if (ch) play(ch, currentRail);
}

// ---------- player controls ----------
const C = (k) => $('ctrl').querySelector(`[data-c="${k}"]`);
const V = $('video');
V.volume = TVSTATE.get().volume ?? 1; V.muted = !!TVSTATE.get().muted; $('vol').value = V.volume;
TVSTATE.bind(V);
function paintCtrl() {
  C('prev').innerHTML = icon('skip-back', 18); C('next').innerHTML = icon('skip-forward', 18);
  C('play').innerHTML = icon(V.paused ? 'play' : 'pause', 20);
  C('mute').innerHTML = icon(V.muted || V.volume === 0 ? 'volume-x' : 'volume-2', 18);
  C('fav').innerHTML = icon('star', 18); C('fav').classList.toggle('on', !!current?.favourite);
  C('fav').title = current?.favourite ? 'Remove from favourites (S)' : 'Add to favourites (S)';
  C('folder').innerHTML = icon('folder-plus', 18);
  C('pip').innerHTML = icon('picture-in-picture-2', 18);
  C('full').innerHTML = icon('maximize', 18);
}
function tvToast(text) {
  let t = document.querySelector('.toast-tv');
  if (!t) { t = document.createElement('div'); t.className = 'toast-tv'; $('player').appendChild(t); }
  t.textContent = text; t.style.opacity = 1;
  clearTimeout(t._t); t._t = setTimeout(() => { t.style.opacity = 0; }, 1800);
}
function togglePlay() { userPaused = !V.paused; TVSTATE.set({ paused: userPaused }); userPaused ? V.pause() : (V._autoMuted = false, V.play().catch(() => {})); }
function toggleMute() { V._autoMuted = false; V.muted = !V.muted; if (!V.muted && V.volume === 0) V.volume = 0.5; paintCtrl(); }
async function toggleFav() {
  if (!current) return;
  current.favourite = current.favourite ? 0 : 1;
  await api(`/api/tv/channels/${current.id}`, { method: 'PATCH', body: { favourite: current.favourite } });
  tvToast(current.favourite ? `★ ${title(current)} added to Favourites` : `Removed from Favourites`);
  paintCtrl(); loadRails();
}
async function addToFolder() {
  if (!current) return;
  const home = await api('/api/tv/home');
  const names = home.folders.map((f, i) => `${i + 1}. ${f.name}`).join('\n');
  const ans = prompt(`Add ${title(current)} to which folder?\n${names}${names ? '\n' : ''}\nType a number, or a new folder name:`);
  if (!ans) return;
  const n = Number(ans), f = home.folders[n - 1];
  if (f) await api(`/api/tv/folders/${f.id}`, { method: 'PATCH', body: { add: [current.id] } });
  else await api('/api/tv/folders', { method: 'POST', body: { name: ans, ids: [current.id] } });
  tvToast(`Added to ${f ? f.name : ans}`); loadRails();
}
C('play').onclick = togglePlay; C('mute').onclick = toggleMute;
C('prev').onclick = () => step(-1); C('next').onclick = () => step(1);
C('fav').onclick = toggleFav; C('folder').onclick = addToFolder;
C('full').onclick = () => toggleFull();
C('pip').onclick = async () => { try { document.pictureInPictureElement ? await document.exitPictureInPicture() : await V.requestPictureInPicture(); } catch (e) { tvToast('Picture in picture is not available here'); } };
$('vol').oninput = () => { V.volume = Number($('vol').value); V.muted = V.volume === 0; V._autoMuted = false; paintCtrl(); };
V.addEventListener('play', paintCtrl); V.addEventListener('pause', paintCtrl); V.addEventListener('volumechange', paintCtrl);
// Controls fade out after 3 s without mouse movement, like Apple TV.
let idleT;
const wake = () => { $('player').classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => $('player').classList.add('idle'), 3000); };
$('player').addEventListener('mousemove', wake); $('player').addEventListener('click', wake);
wake(); paintCtrl();

// Recover when playback stalls, or when the page comes back (Back button, tab switch, sleep).
function restart() { if (current && $('camview').classList.contains('hidden')) play(current, currentRail, { quiet: true }); }
let lastTime = 0, stuckFor = 0;
setInterval(() => {
  if (!current || !current._playing || userPaused || document.hidden || !$('camview').classList.contains('hidden')) { stuckFor = 0; return; }
  if (V.currentTime === lastTime) { stuckFor += 2; if (stuckFor >= 12) { stuckFor = 0; restart(); } }
  else { stuckFor = 0; lastTime = V.currentTime; }
}, 2000);
window.addEventListener('pageshow', (e) => { if (e.persisted) restart(); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && current && !userPaused && (V.paused || V.readyState < 3)) restart();
});

// ---------- cameras on the TV ----------
CCTV_CLICK = (id, name) => {
  $('video').pause();
  $('camview').src = `/stream/${encodeURIComponent(id)}?${camOverlayQS()}&hq=1`;
  $('camview').classList.remove('hidden'); $('camback').classList.remove('hidden');
  $('msg').innerHTML = '';
  $('camback').textContent = `‹ Back to TV · ${name}`;
};
function backToTV() {
  if ($('camview').classList.contains('hidden')) return;
  $('camview').src = ''; $('camview').classList.add('hidden'); $('camback').classList.add('hidden');
  $('video').play().catch(() => {});
}
$('camback').onclick = backToTV;
// Away mode: someone detected -> camera pops up over the TV for 15 s.
let pipUntil = 0;
async function watchCameras() {
  try {
    const s = await api('/api/status');
    if (tvcfg.popup === false || s.info.mode !== 'away') return;
    const hit = s.cameras.find(c => (c.objects.person || 0) > 0 && (Object.values(c.objects).reduce((a, b) => a + b, 0) - c.still) > 0);
    if (hit && Date.now() > pipUntil) {
      pipUntil = Date.now() + 15000;
      const p = $('pip');
      p.innerHTML = `<img src="/api/snapshot/${encodeURIComponent(hit.id)}?raw=0&${camOverlayQS()}&t=${Date.now()}" alt=""><span class="glass">${icon('user', 12)} ${esc(hit.name)}</span>`;
      p.onclick = () => { p.classList.add('hidden'); CCTV_CLICK(hit.id, hit.name); };
      p.classList.remove('hidden');
      const iv = setInterval(() => { const img = p.querySelector('img'); if (img) img.src = `/api/snapshot/${encodeURIComponent(hit.id)}?raw=0&${camOverlayQS()}&t=${Date.now()}`; }, 1000);
      setTimeout(() => { clearInterval(iv); p.classList.add('hidden'); }, 15000);
    }
  } catch (e) {}
}
setInterval(watchCameras, 2000);

// ---------- keys (keyboard or a remote) ----------
document.addEventListener('keydown', (e) => {
  if (!$('mgr').classList.contains('hidden')) { if (e.key === 'Escape') closeManager(); return; }
  if (e.target.matches('input, select, textarea')) return;
  const f = document.activeElement?.classList.contains('ch') ? document.activeElement : null;
  if (e.key === 'f' || e.key === 'F') return toggleFull();
  if (e.key === ' ' && !f) { e.preventDefault(); wake(); return togglePlay(); }
  if (e.key === 'm' || e.key === 'M') { wake(); return toggleMute(); }
  if (e.key === 's' || e.key === 'S') { wake(); return toggleFav(); }
  if (e.key === 'Escape') return backToTV();
  if (!f && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); return step(e.key === 'ArrowDown' ? 1 : -1); }
  if (!f && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); return document.querySelector('.ch.playing, .ch')?.focus(); }
  if (f) {
    const rows = [...document.querySelectorAll('.rail')], row = f.parentElement, ri = rows.indexOf(row);
    const cards = [...row.children], ci = cards.indexOf(f);
    let t = null;
    if (e.key === 'ArrowRight') t = cards[ci + 1];
    if (e.key === 'ArrowLeft') t = cards[ci - 1];
    if (e.key === 'ArrowDown') t = rows[ri + 1]?.children[Math.min(ci, rows[ri + 1].children.length - 1)];
    if (e.key === 'ArrowUp') t = rows[ri - 1]?.children[Math.min(ci, rows[ri - 1].children.length - 1)];
    if (t) { e.preventDefault(); t.focus(); t.scrollIntoView({ block: 'nearest', inline: 'center' }); }
  }
});
$('player').ondblclick = (e) => { if (!e.target.closest('.ctrl')) toggleFull(); };

// ---------- channel manager ----------
let mgrView = { view: 'all' }, mgrRows = [], selected = new Set(), folders = [], dragId = null;
$('mgr-close').innerHTML = icon('x', 18);
$('mgr-close').onclick = closeManager;
$('browse').onclick = () => openManager({ view: 'all' });
function closeManager() { $('mgr').classList.add('hidden'); loadRails(); }
async function openManager(view) {
  mgrView = view.country ? { view: 'all', country: view.country } : view;
  $('mgr').classList.remove('hidden');
  const home = await api('/api/tv/home');
  folders = home.folders;
  const cs = $('m-country');
  if (cs.options.length < 2) {
    cs.innerHTML = '<option value="">All countries</option>' + home.facets.countries.map(c => `<option value="${esc(c.country)}">${esc(countryName(c.country))} (${c.n})</option>`).join('');
    $('m-cat').innerHTML = '<option value="">All categories</option>' + home.facets.categories.map(([c, n]) => `<option value="${esc(c)}">${esc(c)} (${n})</option>`).join('');
  }
  cs.value = mgrView.country || '';
  renderSide(home);
  loadList();
}
function renderSide(home) {
  const s = $('mgr-side'), st = home.facets.status;
  const broken = (st.dead || 0) + (st.blocked || 0) + (st.unsupported || 0);
  s.innerHTML = `
    <button data-v="all">${icon('tv', 14)} All channels</button>
    <button data-v="fav">★ Favourites <em>${home.favourites.length}</em></button>
    <button data-v="hidden">${icon('video-off', 14)} Hidden</button>
    <div class="sec">Folders</div>
    ${folders.map(f => `<button data-f="${f.id}">${icon('shapes', 14)} ${esc(f.name)} <em>${f.channels.length}</em></button>`).join('')}
    <button data-new>+ New folder</button>
    <div class="sec">Link check</div>
    <div class="hint" style="padding:0 10px">${st.ok || 0} working · ${broken} broken · ${st.unknown || 0} unchecked</div>`;
  s.querySelectorAll('button').forEach(b => {
    const on = (b.dataset.v && b.dataset.v === mgrView.view && !mgrView.folder) || (b.dataset.f && Number(b.dataset.f) === mgrView.folder);
    b.classList.toggle('on', !!on);
    b.onclick = async () => {
      if ('new' in b.dataset) {
        const name = prompt('Folder name', 'News'); if (!name) return;
        await api('/api/tv/folders', { method: 'POST', body: { name, ids: [...selected] } });
        selected.clear(); return openManager(mgrView);
      }
      mgrView = b.dataset.f ? { folder: Number(b.dataset.f) } : { view: b.dataset.v };
      selected.clear(); openManager(mgrView);
    };
  });
}
$('m-status').querySelectorAll('button').forEach(b => b.onclick = () => {
  $('m-status').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); loadList();
});
let qTimer; $('m-q').oninput = () => { clearTimeout(qTimer); qTimer = setTimeout(loadList, 250); };
$('m-country').onchange = $('m-cat').onchange = loadList;

async function loadList() {
  const status = $('m-status').querySelector('.on').dataset.v;
  const folder = mgrView.folder ? folders.find(f => f.id === mgrView.folder) : null;
  let rows, total;
  if (folder) {
    rows = folder.channels; total = rows.length;
    $('mgr-title').innerHTML = `${icon('shapes', 16)} ${esc(folder.name)} <button class="btn sm ghost" id="f-ren">Rename</button><button class="btn sm ghost danger" id="f-del">Delete folder</button>`;
    $('f-ren').onclick = async () => { const n = prompt('Folder name', folder.name); if (n) { await api(`/api/tv/folders/${folder.id}`, { method: 'PATCH', body: { name: n } }); openManager(mgrView); } };
    $('f-del').onclick = async () => { if (confirm(`Delete folder "${folder.name}"? The channels stay.`)) { await api(`/api/tv/folders/${folder.id}`, { method: 'DELETE' }); openManager({ view: 'all' }); } };
  } else if (mgrView.view === 'fav') {
    rows = (await api('/api/tv/home')).favourites; total = rows.length;
    $('mgr-title').textContent = 'Favourites';
  } else {
    const q = new URLSearchParams({ q: $('m-q').value, country: $('m-country').value, category: $('m-cat').value, status, limit: 400, all: mgrView.view === 'hidden' || status === 'broken' ? 1 : 0 });
    const r = await api('/api/tv/channels?' + q);
    rows = mgrView.view === 'hidden' ? r.channels.filter(c => c.hidden) : r.channels; total = mgrView.view === 'hidden' ? rows.length : r.total;
    $('mgr-title').textContent = mgrView.view === 'hidden' ? 'Hidden channels' : 'Channels';
  }
  mgrRows = rows;
  $('m-count').textContent = `${total} channel${total === 1 ? '' : 's'}${total > rows.length ? `, showing ${rows.length}, search to narrow` : ''}`;
  const sortable = !!folder || mgrView.view === 'fav';
  const list = $('m-list'); list.innerHTML = '';
  for (const ch of rows) list.appendChild(mrow(ch, sortable, folder));
  if (!rows.length) list.innerHTML = '<div class="empty">Nothing here yet.</div>';
  renderBulk();
}
function mrow(ch, sortable, folder) {
  const r = document.createElement('div');
  r.className = 'mrow'; r.dataset.id = ch.id;
  r.innerHTML = `<input type="checkbox" ${selected.has(ch.id) ? 'checked' : ''}>
    <span class="sdot ${esc(ch.status)}" title="${esc(ch.status)}${ch.reason ? ': ' + esc(ch.reason) : ''}"></span>
    ${ch.logo ? `<img class="lg" src="${esc(ch.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="lg"></span>'}
    <div class="nm">${esc(title(ch))}${ch.custom_name ? `<small>${esc(ch.name)}</small>` : ''}<small>${esc(ch.country || '')}${ch.quality ? ' · ' + esc(ch.quality) : ''}</small></div>
    <span class="why">${BAD.includes(ch.status) ? esc(ch.reason || ch.status) : ''}</span>
    <div class="acts">
      <button title="Play">${icon('play', 13)}</button>
      <button class="star ${ch.favourite ? 'on' : ''}" title="Favourite">★</button>
      <button title="Rename">Rename</button>
      <button title="Check this link">Check</button>
      <button title="${ch.hidden ? 'Show' : 'Hide'}">${ch.hidden ? 'Show' : 'Hide'}</button>
      ${folder ? '<button title="Remove from folder">Remove</button>' : ''}
    </div>`;
  const [bPlay, bStar, bRen, bChk, bHide, bRem] = r.querySelectorAll('.acts button');
  r.querySelector('input').onchange = (e) => { e.target.checked ? selected.add(ch.id) : selected.delete(ch.id); renderBulk(); };
  bPlay.onclick = () => { closeManager(); play(ch, { channels: mgrRows }); };
  bStar.onclick = async () => { ch.favourite = ch.favourite ? 0 : 1; bStar.classList.toggle('on'); await api(`/api/tv/channels/${ch.id}`, { method: 'PATCH', body: { favourite: ch.favourite } }); };
  bRen.onclick = async () => { const n = prompt('Channel name (empty = original)', title(ch)); if (n === null) return; await api(`/api/tv/channels/${ch.id}`, { method: 'PATCH', body: { custom_name: n.trim() && n.trim() !== ch.name ? n.trim() : null } }); loadList(); };
  bChk.onclick = async () => { bChk.textContent = '…'; const x = await api(`/api/tv/channels/${ch.id}/check`, { method: 'POST' }); ch.status = x.status; ch.reason = x.reason; r.replaceWith(mrow(ch, sortable, folder)); };
  bHide.onclick = async () => { await api(`/api/tv/channels/${ch.id}`, { method: 'PATCH', body: { hidden: ch.hidden ? 0 : 1 } }); loadList(); };
  if (bRem) bRem.onclick = async () => { await api(`/api/tv/folders/${folder.id}`, { method: 'PATCH', body: { remove: ch.id } }); openManager(mgrView); };
  if (sortable) {  // drag to reorder favourites and folders
    r.draggable = true;
    r.ondragstart = () => { dragId = ch.id; r.classList.add('drag'); };
    r.ondragend = () => r.classList.remove('drag');
    r.ondragover = (e) => { e.preventDefault(); };
    r.ondrop = async (e) => {
      e.preventDefault();
      const ids = mgrRows.map(c => c.id).filter(id => id !== dragId);
      ids.splice(ids.indexOf(ch.id), 0, dragId);
      mgrRows = ids.map(id => mgrRows.find(c => c.id === id));
      if (folder) await api(`/api/tv/folders/${folder.id}`, { method: 'PATCH', body: { order: ids } });
      else await api('/api/tv/favourites/order', { method: 'POST', body: { ids } });
      openManager(mgrView);
    };
  }
  return r;
}
function renderBulk() {
  const b = $('bulk');
  b.classList.toggle('hidden', !selected.size);
  if (!selected.size) return;
  b.innerHTML = `<b>${selected.size} selected</b>
    <button class="btn sm" data-a="fav">★ Favourite</button>
    <select data-a="folder"><option value="">Add to folder…</option>${folders.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}<option value="new">+ New folder…</option></select>
    <button class="btn sm" data-a="hide">Hide</button>
    <button class="btn sm" data-a="check">Check links</button>
    <button class="btn sm ghost" data-a="none">Clear</button>`;
  const ids = [...selected];
  b.querySelector('[data-a=fav]').onclick = async () => { for (const id of ids) await api(`/api/tv/channels/${id}`, { method: 'PATCH', body: { favourite: 1 } }); selected.clear(); openManager(mgrView); };
  b.querySelector('[data-a=hide]').onclick = async () => { for (const id of ids) await api(`/api/tv/channels/${id}`, { method: 'PATCH', body: { hidden: 1 } }); selected.clear(); loadList(); };
  b.querySelector('[data-a=check]').onclick = async () => { await api('/api/tv/check', { method: 'POST', body: { ids } }); selected.clear(); pollCheck(); };
  b.querySelector('[data-a=none]').onclick = () => { selected.clear(); loadList(); };
  b.querySelector('[data-a=folder]').onchange = async (e) => {
    let fid = e.target.value; if (!fid) return;
    if (fid === 'new') { const name = prompt('Folder name'); if (!name) return; await api('/api/tv/folders', { method: 'POST', body: { name, ids } }); }
    else await api(`/api/tv/folders/${fid}`, { method: 'PATCH', body: { add: ids } });
    selected.clear(); openManager(mgrView);
  };
}
// footer: refresh list, check links, remove broken
$('m-import').onclick = async () => { $('m-import').disabled = true; $('m-check').textContent = 'Downloading channel list…'; const r = await api('/api/tv/import', { method: 'POST' }); $('m-check').textContent = r.message; $('m-import').disabled = false; openManager(mgrView); };
$('m-checkall').onclick = async () => { await api('/api/tv/check', { method: 'POST', body: {} }); pollCheck(); };
$('m-remove').onclick = async () => {
  if (!confirm('Remove all links that failed the check? Favourites and folder channels are kept (just hidden). A list refresh brings back any that are still listed.')) return;
  const r = await api('/api/tv/remove-broken', { method: 'POST' }); $('m-check').textContent = `Removed ${r.removed} broken links`; openManager(mgrView);
};
async function pollCheck() {
  const c = await api('/api/tv/check');
  const p = $('m-prog');
  p.classList.toggle('hidden', !c.running);
  if (c.running) {
    p.firstElementChild.style.width = (c.done / Math.max(1, c.total) * 100) + '%';
    $('m-check').textContent = `Checking ${c.done} / ${c.total} · ${c.ok} working`;
    setTimeout(pollCheck, 1500);
  } else if (c.total) {
    $('m-check').textContent = `Last check: ${c.ok} working, ${c.broken} broken`;
    if (!$('mgr').classList.contains('hidden')) loadList();
  }
}

window.addEventListener('pagehide', () => { if (hls) { hls.destroy(); hls = null; } });

// ---------- layout: player stays 16:9, widgets and rails flex around it ----------
function layoutTV() {
  const wrap = document.querySelector('.live-wrap'), main = document.querySelector('.tv-main'), p = $('player');
  const sides = [...wrap.querySelectorAll('.widgets')].filter(e => !e.classList.contains('hidden')).length;
  const gap = 12, W = wrap.clientWidth - 24 - sides * (240 + gap), H = wrap.clientHeight - 24;
  const railsMin = Math.min(300, H * 0.38);  // keep room for about two rows of channels
  let pw = Math.min(W, (H - railsMin - gap) * 16 / 9);
  pw = Math.max(320, Math.floor(pw));
  main.style.width = pw + 'px';
  p.style.height = Math.floor(pw * 9 / 16) + 'px';
}
new ResizeObserver(layoutTV).observe(document.querySelector('.live-wrap'));
window.addEventListener('fullscreenchange', () => { if (document.fullscreenElement === $('player')) $('player').style.height = ''; else layoutTV(); });

// ---------- start ----------
(async () => {
  cfg = (await api('/api/config')).config; tvcfg = cfg.tv || {};
  WIDGET_CFG = cfg;
  buildNav(true);
  window.TOAST_CLICK = (ev) => CCTV_CLICK(ev.camera, ev.camera);
  mountWidgets(cfg.widgets_tv || null, $('w-left'), $('w-right'), TV_WIDGET_DEFAULTS);
  layoutTV();
  if (!tvcfg.enabled) $('msg').innerHTML = `${icon('tv', 34)}<div>TV is switched off.</div><small><a href="/settings#tv">Turn it on in Settings</a></small>`;
  else { loadRails(); pollCheck(); }
})();
