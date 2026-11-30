// Apple-style weather: compact pill + popover card. Data from /api/weather (Open-Meteo).
const WMO = (code, day) => {
  const d = day !== 0;
  if (code === 0) return ['Clear', d ? 'sun' : 'moon', 'clear'];
  if (code <= 2) return [code === 1 ? 'Mostly clear' : 'Partly cloudy', d ? 'cloud-sun' : 'cloud-moon', 'clear'];
  if (code === 3) return ['Cloudy', 'cloud', 'cloudy'];
  if (code <= 48) return ['Fog', 'cloud-fog', 'cloudy'];
  if (code <= 57) return ['Drizzle', 'cloud-drizzle', 'rain'];
  if (code <= 67) return ['Rain', 'cloud-rain', 'rain'];
  if (code <= 77) return ['Snow', 'cloud-snow', 'cloudy'];
  if (code <= 82) return ['Showers', 'cloud-rain', 'rain'];
  if (code <= 86) return ['Snow showers', 'cloud-snow', 'cloudy'];
  return ['Thunderstorm', 'cloud-lightning', 'rain'];
};
let wx = null;
async function loadWeather(mini) {
  try {
    const r = await fetch('/api/weather');
    if (!r.ok) { mini.classList.add('hidden'); return; }
    wx = await r.json();
    if (!wx.configured) {
      mini.innerHTML = `${icon('map-pin', 14)}<span class="hl">Set weather location</span>`;
      mini.onclick = () => location.href = '/settings#weather';
      mini.classList.remove('hidden');
      return;
    }
    const c = wx.data.current, dl = wx.data.daily;
    const [label, ic] = WMO(c.weather_code, c.is_day);
    mini.innerHTML = `${icon(ic, 17)}<b>${Math.round(c.temperature_2m)}°</b><span class="hl">H ${Math.round(dl.temperature_2m_max[0])}° L ${Math.round(dl.temperature_2m_min[0])}°</span>`;
    mini.title = `${wx.name}: ${label}`;
    mini.onclick = (e) => { e.stopPropagation(); toggleWxCard(mini); };
    mini.classList.remove('hidden');
  } catch (e) { mini.classList.add('hidden'); }
}
function toggleWxCard(anchor) {
  let pop = document.getElementById('wx-pop');
  if (pop) { pop.remove(); return; }
  const d = wx.data, c = d.current, dl = d.daily, h = d.hourly;
  const [label, ic, kind] = WMO(c.weather_code, c.is_day);
  const hm = (iso) => iso.slice(11, 16);
  // next 12 hours from the current local hour
  const nowIdx = Math.max(0, h.time.findIndex(t => t.slice(0, 13) === c.time.slice(0, 13)));
  const hours = h.time.slice(nowIdx, nowIdx + 12).map((t, i) => {
    const j = nowIdx + i, [, hic] = WMO(h.weather_code[j], h.is_day[j]);
    const p = h.precipitation_probability?.[j];
    return `<div><span>${i ? hm(t).slice(0, 2) : 'Now'}</span><span class="p">${p >= 20 ? p + '%' : ''}</span>${icon(hic, 20)}<b>${Math.round(h.temperature_2m[j])}°</b></div>`;
  }).join('');
  pop = document.createElement('div');
  pop.id = 'wx-pop';
  pop.className = `wx-pop ${kind}${c.is_day ? '' : ' night'}`;
  pop.innerHTML = `
    <div class="loc">${icon('map-pin', 14)}${esc(wx.name)}</div>
    <div class="big">${Math.round(c.temperature_2m)}°</div>
    <div class="cond">${label}</div>
    <div class="sub">H:${Math.round(dl.temperature_2m_max[0])}°  L:${Math.round(dl.temperature_2m_min[0])}° · Feels like ${Math.round(c.apparent_temperature)}°</div>
    <div class="hours">${hours}</div>
    <div class="facts">
      <div>${icon('sunrise', 14)} Sunrise <b>${hm(dl.sunrise[0])}</b></div>
      <div>${icon('sunset', 14)} Sunset <b>${hm(dl.sunset[0])}</b></div>
      <div>${icon('wind', 14)} Wind <b>${Math.round(c.wind_speed_10m)} km/h</b></div>
      <div>${icon('droplets', 14)} Humidity <b>${c.relative_humidity_2m}%</b></div>
      <div>${icon('umbrella', 14)} Rain today <b>${dl.precipitation_probability_max?.[0] ?? 0}%</b></div>
      <div>${icon(ic, 14)} ${label}</div>
    </div>`;
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = (r.bottom + 8) + 'px';
  pop.style.left = Math.max(8, Math.min(innerWidth - 348, r.left + r.width / 2 - 170)) + 'px';
  pop.onclick = (e) => e.stopPropagation();
  setTimeout(() => document.addEventListener('click', () => pop.remove(), { once: true }), 0);
}
