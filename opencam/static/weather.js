// Apple-style widgets for the live page: Weather (Open-Meteo) and Network traffic.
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

// ---------- Weather ----------
async function renderWeather(el) {
  let wx;
  try {
    const r = await fetch('/api/weather');
    wx = await r.json();
    if (!r.ok) throw new Error(wx.detail || 'unavailable');
  } catch (e) {
    el.className = 'widget wx cloudy';
    el.innerHTML = `<div class="wx-top"><span class="wx-city">Weather</span></div><div class="wx-msg">Can't reach the weather service right now.</div>`;
    return;
  }
  if (!wx.configured) {
    el.className = 'widget wx clear';
    el.innerHTML = `<div class="wx-top"><span class="wx-city">Weather</span></div>
      <div class="wx-msg">Choose your location to see the forecast.</div>
      <a class="wx-set" href="/settings#weather">${icon('map-pin', 13)} Set location</a>`;
    return;
  }
  const d = wx.data, c = d.current, dl = d.daily, h = d.hourly;
  const [label, ic, kind] = WMO(c.weather_code, c.is_day);
  const T = (v) => Math.round(v) + '°';
  const hm = (iso) => iso.slice(11, 16);
  const nowIdx = Math.max(0, h.time.findIndex(t => t.slice(0, 13) === c.time.slice(0, 13)));
  const hours = [];
  for (let i = 0; i < 6; i++) {
    const j = nowIdx + i;
    if (j >= h.time.length) break;
    const [, hic] = WMO(h.weather_code[j], h.is_day[j]);
    const p = h.precipitation_probability?.[j] ?? 0;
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

// ---------- Network ----------
const mbps = (b) => b >= 1e6 ? (b / 1e6).toFixed(b >= 1e8 ? 0 : 1) : (b / 1e3).toFixed(0);
const unit = (b) => b >= 1e6 ? 'Mb/s' : 'kb/s';
function areaPath(vals, max, W, H) {
  if (!vals.length) return '';
  const step = W / Math.max(1, vals.length - 1);
  const pts = vals.map((v, i) => [i * step, H - (v / max) * (H - 4) - 2]);
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {  // smooth curve
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  return d;
}
async function renderNetwork(el, onlineCams) {
  let n;
  try { n = await (await fetch('/api/network')).json(); } catch (e) { return; }
  const s = n.samples.slice(-120);  // last 2 minutes
  const rx = s.map(x => x[1]), tx = s.map(x => x[2]);
  const max = Math.max(1e5, ...rx, ...tx) * 1.15, W = 260, H = 70;
  const rxLine = areaPath(rx, max, W, H), txLine = areaPath(tx, max, W, H);
  el.className = 'widget net';
  el.innerHTML = `
    <div class="net-title">${icon('wifi', 13)} Network</div>
    <div class="net-nums">
      <div><span class="net-k rx">${icon('arrow-down', 12)} Download</span><b>${mbps(n.rx_bps)}</b><i>${unit(n.rx_bps)}</i></div>
      <div><span class="net-k tx">${icon('arrow-up', 12)} Upload</span><b>${mbps(n.tx_bps)}</b><i>${unit(n.tx_bps)}</i></div>
    </div>
    <svg class="net-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs><linearGradient id="rxg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a84ff" stop-opacity=".35"/><stop offset="1" stop-color="#0a84ff" stop-opacity="0"/></linearGradient></defs>
      ${rxLine ? `<path d="${rxLine} L${W},${H} L0,${H} Z" fill="url(#rxg)"/><path d="${rxLine}" fill="none" stroke="#0a84ff" stroke-width="1.8"/>` : ''}
      ${txLine ? `<path d="${txLine}" fill="none" stroke="#ff9f0a" stroke-width="1.5"/>` : ''}
    </svg>
    <div class="net-foot"><span>2 min</span><span>${n.ip ? 'Mac ' + esc(n.ip) + ' · ' : ''}${onlineCams} camera${onlineCams === 1 ? '' : 's'} live</span></div>`;
}
