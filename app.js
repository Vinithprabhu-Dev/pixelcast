import { W, H, GEO, renderFrame, dither, mixBuffers, barCenterX } from './scene.js';
import { rgbRamp, pageFor, rampFor, INK } from './palettes.js';

const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');
const FORCE_STATE = params.get('state');
const FORCE_HOUR = params.has('hour') ? Number(params.get('hour')) : null;
const FALLBACK = { lat: 12.9141, lon: 74.856, name: 'Mangalore' };

const SNAP_KEY = 'pixelcast.snapshot.v1';
const HINT_DEFAULT = 'Drag across the card to move through the day';

const art = document.getElementById('art');
const ctx = art.getContext('2d', { alpha: false });
const img = ctx.createImageData(W, H);

const buf = new Float32Array(W * H);
const shown = new Float32Array(W * H);
const prev = new Float32Array(W * H);

const el = {
  card: document.getElementById('card'),
  place: document.getElementById('place'),
  cond: document.getElementById('cond'),
  hourlabel: document.getElementById('hourlabel'),
  axis: document.getElementById('axis'),
  hint: document.getElementById('hint'),
  refresh: document.getElementById('refresh'),
  install: document.getElementById('install'),
  update: document.getElementById('update'),
  ptrBar: document.getElementById('ptrbar'),
};

let data = null;
let selected = 12;
const labelBox = { key: '', w: 0, h: 0 };
let lastState = null;
let fadeT = 1;
let t0 = performance.now();
let intro = null;
let flash = 0;
let nextFlash = 3;

let source = 'live'; // live | cached | demo
let savedAt = 0;
let lastPage = '';
let refreshing = false;

// ---------------------------------------------------------------- weather data

function demoData() {
  const temps = [21, 20, 20, 19, 19, 20, 22, 24, 26, 28, 29, 30, 30, 29, 28, 27, 26, 25, 24, 23, 23, 22, 22, 21];
  const codes = [45, 45, 45, 45, 3, 3, 2, 1, 0, 0, 0, 0, 0, 1, 2, 3, 61, 63, 0, 1, 0, 0, 0, 0];
  const precip = [0, 0, 0, 0, 10, 10, 0, 0, 0, 0, 0, 0, 0, 5, 20, 45, 70, 85, 30, 10, 0, 0, 0, 0];
  const isDay = temps.map((_, h) => h >= 7 && h < 18);
  return {
    place: 'Mangalore',
    temps,
    codes,
    precip,
    isDay,
    sunriseHour: 6.7,
    sunsetHour: 18.1,
    sunsetLabel: '6:06 pm',
    nowHour: new Date().getHours(),
  };
}

function snapshot() {
  try {
    const raw = localStorage.getItem(SNAP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.data || !Array.isArray(parsed.data.temps)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveSnapshot(d) {
  try {
    localStorage.setItem(SNAP_KEY, JSON.stringify({ savedAt: Date.now(), data: d }));
  } catch {
    /* private mode or a full quota: the app still works, it just can't cache */
  }
}

async function fetchWeather() {
  let lat = params.has('lat') ? Number(params.get('lat')) : NaN;
  let lon = params.has('lon') ? Number(params.get('lon')) : NaN;
  let name = params.get('name');
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    const pos = await new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
        () => resolve(null),
        { timeout: 6000, maximumAge: 600000 },
      );
    });
    // a 0,0 fix means the browser had no real location; use the fallback city
    const unusable = pos && Math.abs(pos.lat) < 0.5 && Math.abs(pos.lon) < 0.5;
    if (pos && !unusable) {
      lat = pos.lat;
      lon = pos.lon;
    } else {
      lat = FALLBACK.lat;
      lon = FALLBACK.lon;
      name = FALLBACK.name;
    }
  }

  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${lat}&longitude=${lon}` +
    '&hourly=temperature_2m,weather_code,precipitation_probability,is_day' +
    '&daily=sunrise,sunset&current=temperature_2m,weather_code,is_day' +
    '&timezone=auto&forecast_days=1';

  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('weather ' + res.status);
  const fromCache = res.headers.get('x-pixelcast-cached') === '1';
  const j = await res.json();
  const times = j.hourly.time;
  const temps = j.hourly.temperature_2m.map((v) => (v == null ? 20 : v));
  const codes = j.hourly.weather_code.map((v) => (v == null ? 0 : v));
  const precip = (j.hourly.precipitation_probability || []).map((v) => (v == null ? 0 : v));
  const isDay = (j.hourly.is_day || []).map((v) => v === 1);
  const sunrise = j.daily.sunrise[0];
  const sunset = j.daily.sunset[0];
  const hourOf = (iso) => {
    const d = new Date(iso);
    return d.getHours() + d.getMinutes() / 60;
  };
  const sunsetHour = hourOf(sunset);
  const nowHour = new Date().getHours();

  if (!name) name = await reverseName(lat, lon);

  const d = {
    place: name || FALLBACK.name,
    temps,
    codes,
    precip,
    isDay,
    sunriseHour: hourOf(sunrise),
    sunsetHour,
    sunsetLabel: fmtClock(sunsetHour),
    nowHour,
    lat,
    lon,
  };
  return { d, fromCache };
}

async function reverseName(lat, lon) {
  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
    );
    if (!res.ok) return null;
    const j = await res.json();
    return j.city || j.locality || j.principalSubdivision || null;
  } catch {
    return null;
  }
}

// Live forecast first; if that fails, the last one this device saw; if there is
// no snapshot either, the built-in sample so the card is never empty.
async function loadWeather() {
  if (DEMO) {
    source = 'demo';
    return demoData();
  }
  try {
    const { d, fromCache } = await fetchWeather();
    if (!fromCache) {
      source = 'live';
      savedAt = Date.now();
      saveSnapshot(d);
      return d;
    }
    // the service worker replayed a stored forecast: show that, labelled
    const snap = snapshot();
    if (snap) {
      const cached = snap.data;
      cached.nowHour = new Date().getHours();
      source = 'cached';
      savedAt = snap.savedAt;
      return cached;
    }
    source = 'cached';
    savedAt = Date.now();
    return d;
  } catch (err) {
    const snap = snapshot();
    if (snap) {
      const d = snap.data;
      d.nowHour = new Date().getHours();
      source = 'cached';
      savedAt = snap.savedAt;
      return d;
    }
    source = 'demo';
    return demoData();
  }
}

// ---------------------------------------------------------------- status line

function ago(ms) {
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  return 'yesterday';
}

function updateStatus() {
  if (source === 'live') {
    el.hint.textContent = HINT_DEFAULT;
    el.hint.classList.remove('stale');
    return;
  }
  el.hint.classList.add('stale');
  if (source === 'cached') {
    const lead = navigator.onLine ? "Couldn't refresh" : 'Offline';
    el.hint.textContent = `${lead} · updated ${ago(savedAt)}`;
  } else {
    el.hint.textContent = 'Sample weather · no forecast available';
  }
}

async function refresh() {
  if (refreshing || DEMO) return;
  refreshing = true;
  el.refresh.classList.add('busy');
  el.ptrBar.style.transition = '';
  el.ptrBar.style.width = '100%';
  const previous = el.hint.textContent;
  el.hint.textContent = 'Refreshing…';
  el.hint.classList.remove('stale');

  const d = await loadWeather();
  data = d;
  selected = d.nowHour ?? new Date().getHours();
  if (intro) intro.active = false;
  refreshing = false;
  el.refresh.classList.remove('busy');
  setTimeout(() => {
    el.ptrBar.style.width = '0%';
  }, 220);

  if (source === 'live') {
    el.hint.textContent = previous === HINT_DEFAULT ? HINT_DEFAULT : 'Forecast updated';
    el.hint.classList.remove('stale');
    if (previous !== HINT_DEFAULT) setTimeout(updateStatus, 1800);
  } else {
    updateStatus();
  }
}

el.refresh.addEventListener('click', refresh);

// Pull down on the page (anywhere but the card, which drags the hour) to refresh.
let pullStart = null;
let pullDist = 0;
const PULL_THRESHOLD = 64;

window.addEventListener(
  'touchstart',
  (e) => {
    if (e.touches.length !== 1) return;
    if (el.card.contains(e.target)) return;
    if (window.scrollY > 0) return;
    pullStart = e.touches[0].clientY;
    pullDist = 0;
  },
  { passive: true },
);

window.addEventListener(
  'touchmove',
  (e) => {
    if (pullStart == null) return;
    pullDist = e.touches[0].clientY - pullStart;
    if (pullDist <= 0) {
      el.ptrBar.style.width = '0%';
      return;
    }
    const pct = Math.min(100, (pullDist / PULL_THRESHOLD) * 100);
    el.ptrBar.style.transition = 'none';
    el.ptrBar.style.width = `${pct}%`;
  },
  { passive: true },
);

window.addEventListener('touchend', () => {
  if (pullStart == null) return;
  const fired = pullDist >= PULL_THRESHOLD;
  pullStart = null;
  pullDist = 0;
  el.ptrBar.style.transition = '';
  if (fired) {
    refresh();
  } else {
    el.ptrBar.style.width = '0%';
  }
});

// ---------------------------------------------------------------- state mapping

function baseState(code, isDay) {
  if (code === 45 || code === 48) return 'mist';
  if (code >= 95) return 'thunder';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if (code >= 1 && code <= 3) return 'cloudy';
  return isDay ? 'clear' : 'night';
}

function labelFor(code, hour, d) {
  if (code === 0) return d.isDay[hour] ? 'Clear' : 'Clear night';
  if (code === 1) return 'Mostly clear';
  if (code === 2) return 'Clouding over';
  if (code === 3) return 'Overcast';
  if (code === 45) return hour < 11 ? 'Morning mist' : 'Fog';
  if (code === 48) return 'Freezing fog';
  if (code === 51) return 'Light drizzle';
  if (code === 53) return 'Drizzle';
  if (code === 55) return 'Heavy drizzle';
  if (code === 61) return 'Light rain';
  if (code === 63) return 'Rain';
  if (code === 65) return 'Heavy rain';
  if (code === 80) return 'Rain showers';
  if (code === 81) return 'Rain showers';
  if (code === 82) return 'Heavy showers';
  if (code === 95) return 'Thunderstorm';
  if (code === 96 || code === 99) return 'Storm with hail';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code === 85 || code === 86) return 'Snow showers';
  return 'Clear';
}

function stateForHour(d, hour) {
  const code = d.codes[hour] ?? 0;
  const isDay = d.isDay[hour];
  let state = baseState(code, isDay);
  if (Math.abs(hour - d.sunsetHour) < 1 && (state === 'clear' || state === 'night' || state === 'cloudy')) {
    state = 'sunset';
  }
  if (FORCE_STATE) state = FORCE_STATE;
  const night = !isDay && state !== 'sunset';
  const label = state === 'sunset' ? `Sunset ${d.sunsetLabel}` : labelFor(code, hour, d);
  return { state, night, label };
}

function sunPosition(d, hour, state) {
  const dayLen = Math.max(1, d.sunsetHour - d.sunriseHour);
  if (state === 'sunset') {
    return { x: 150, y: 82 };
  }
  if (hour >= d.sunriseHour && hour <= d.sunsetHour) {
    const p = (hour - d.sunriseHour) / dayLen;
    return { x: 24 + p * 172, y: 98 - Math.sin(Math.PI * p) * 78 };
  }
  const nightLen = Math.max(1, 24 - d.sunsetHour + d.sunriseHour);
  let p = hour > d.sunsetHour ? (hour - d.sunsetHour) / nightLen : (24 - d.sunsetHour + hour) / nightLen;
  p = Math.max(0, Math.min(1, p));
  return { x: 30 + p * 160, y: 74 - Math.sin(Math.PI * p) * 46 };
}

function fmtHour(h) {
  if (h === 0) return '12 am';
  if (h === 12) return 'Noon';
  return h < 12 ? `${h} am` : `${h - 12} pm`;
}

function fmtClock(h) {
  const hh = Math.floor(h) % 24;
  const mm = Math.round((h - Math.floor(h)) * 60);
  const suffix = hh >= 12 ? 'pm' : 'am';
  const disp = hh % 12 === 0 ? 12 : hh % 12;
  return `${disp}:${String(mm).padStart(2, '0')} ${suffix}`;
}

// ---------------------------------------------------------------- render loop

function setThemeColor(hex) {
  if (hex === lastPage) return;
  lastPage = hex;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', hex);
}

function frame(ts) {
  const t = (ts - t0) / 1000;
  if (!data) return requestAnimationFrame(frame);

  if (intro && intro.active) {
    const p = Math.min(1, (ts - intro.start) / 900);
    const ease = 1 - Math.pow(1 - p, 3);
    selected = Math.round(intro.from + (intro.to - intro.from) * ease);
    if (p >= 1) intro.active = false;
  }

  const { state, night, label } = stateForHour(data, selected);
  const sun = sunPosition(data, selected, state);
  const temp = Math.round(data.temps[selected]);

  if (state === 'thunder') {
    nextFlash -= 0.016;
    if (nextFlash <= 0) {
      flash = 1;
      nextFlash = 3 + Math.random() * 4;
    }
    flash = Math.max(0, flash - 0.08);
  }

  renderFrame(buf, {
    state,
    night,
    avoid: textBlock(),
    hour: selected,
    selected,
    temps: data.temps,
    precip: data.precip,
    sunX: sun.x,
    sunY: sun.y,
    t,
    tempText: String(temp),
    flash,
  });

  if (state !== lastState) {
    prev.set(shown.length ? shown : buf);
    if (!lastState) prev.set(buf);
    lastState = state;
    fadeT = 0;
  }
  fadeT = Math.min(1, fadeT + 0.06);
  if (fadeT < 1) {
    const k = fadeT * fadeT * (3 - 2 * fadeT);
    for (let i = 0; i < shown.length; i++) shown[i] = prev[i] * (1 - k) + buf[i] * k;
  } else {
    shown.set(buf);
  }

  dither(shown, rgbRamp(state), img);
  ctx.putImageData(img, 0, 0);

  fitPlace(String(temp));
  el.cond.textContent = label;
  el.hourlabel.textContent = fmtHour(selected);
  const knobX = (barCenterX(selected) / W) * 100;
  const min = Math.min(...data.temps);
  const max = Math.max(...data.temps);
  const norm = 0.28 + 0.72 * ((data.temps[selected] - min) / Math.max(1, max - min));
  const knobY = ((GEO.baseY - norm * GEO.maxBar - GEO.knobR - 4 - GEO.knobR - 3) / H) * 100;
  // the floating hour label stays inside the card at both ends, and below its top edge
  const cardW = el.card.clientWidth || W;
  const cardH = el.card.clientHeight || H;
  const labelKey = `${el.hourlabel.textContent}|${cardW}`;
  if (labelKey !== labelBox.key) {
    labelBox.key = labelKey;
    labelBox.w = el.hourlabel.offsetWidth;
    labelBox.h = el.hourlabel.offsetHeight;
  }
  const padX = Math.max(3, cardW * 0.02);
  const labelX = Math.min(
    Math.max((knobX / 100) * cardW, labelBox.w / 2 + padX),
    cardW - labelBox.w / 2 - padX,
  );
  const labelY = Math.min(Math.max((knobY / 100) * cardH, labelBox.h + padX), cardH - padX);
  el.hourlabel.style.left = `${(labelX / cardW) * 100}%`;
  el.hourlabel.style.top = `${(labelY / cardH) * 100}%`;

  const page = pageFor(state);
  document.documentElement.style.setProperty('--page', page);
  document.documentElement.style.setProperty('--card', rampFor(state)[0]);
  document.documentElement.style.setProperty('--ink', INK);
  document.documentElement.style.setProperty(
    '--ink-page',
    state === 'night' ? rampFor(state)[4] : rampFor(state)[0],
  );
  setThemeColor(page);

  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- interaction

function hourFromEvent(e) {
  const rect = el.card.getBoundingClientRect();
  const px = ((e.clientX - rect.left) / rect.width) * W;
  const hour = Math.round(((px - GEO.chartX0) / (GEO.chartX1 - GEO.chartX0)) * 23);
  return Math.max(0, Math.min(23, hour));
}

let dragging = false;
el.card.addEventListener('pointerdown', (e) => {
  if (!data) return;
  dragging = true;
  intro = null;
  el.card.classList.add('dragging');
  el.card.setPointerCapture(e.pointerId);
  selected = hourFromEvent(e);
});
el.card.addEventListener('pointermove', (e) => {
  if (!dragging || !data) return;
  selected = hourFromEvent(e);
});
const stop = (e) => {
  if (!dragging) return;
  dragging = false;
  el.card.classList.remove('dragging');
  try {
    el.card.releasePointerCapture(e.pointerId);
  } catch {}
};
el.card.addEventListener('pointerup', stop);
el.card.addEventListener('pointercancel', stop);
el.card.addEventListener('keydown', (e) => {
  if (!data) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
    selected = Math.max(0, selected - 1);
    intro = null;
    e.preventDefault();
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
    selected = Math.min(23, selected + 1);
    intro = null;
    e.preventDefault();
  }
});

// axis labels sit at the 12am / 6am / noon / 6pm bar centres, nudged inwards so the
// ones at the ends are never cut by the card edge
for (const [hour, label] of [[0, '12 am'], [6, '6 am'], [12, 'Noon'], [18, '6 pm']]) {
  const span = document.createElement('span');
  span.textContent = label;
  span.dataset.at = String(barCenterX(hour) / W);
  el.axis.appendChild(span);
}

function placeAxis() {
  const w = el.axis.clientWidth || W;
  for (const span of el.axis.children) {
    const want = Number(span.dataset.at) * w;
    const half = span.offsetWidth / 2;
    span.style.left = `${Math.min(Math.max(want, half + 2), w - half - 2)}px`;
  }
}
placeAxis();
window.addEventListener('resize', placeAxis);



// The place name has the width between its left edge and the big temperature, which is
// painted into the art. Shrink it to fit, and only cut it with an ellipsis when even the
// smallest size will not do.
let fitKey = '';
function fitPlace(temp) {
  const cardW = el.card.clientWidth || W;
  const key = `${data.place}|${temp}|${cardW}`;
  if (key === fitKey) return;
  fitKey = key;
  const chars = temp.length;
  const totalW = chars * 6 * 5 + (chars - 1) * 3 + 3 + 12;
  const digitsLeft = ((W - 14 - totalW) / W) * cardW;
  const room = Math.max(24, digitsLeft - 0.07 * cardW - 0.03 * cardW);
  el.place.textContent = data.place;
  el.place.style.fontSize = '';
  const base = parseFloat(getComputedStyle(el.place).fontSize) || 18;
  const floor = Math.max(9, base * 0.5);
  let size = base;
  while (size > floor && el.place.scrollWidth > room) {
    size = Math.max(floor, size - 0.5);
    el.place.style.fontSize = `${size}px`;
  }
  let text = data.place;
  while (el.place.scrollWidth > room && text.length > 1) {
    text = text.slice(0, -1);
    el.place.textContent = text.trimEnd();
  }
  if (text !== data.place) el.place.textContent = `${text.trimEnd()}\u2026`;
}

// The place and condition block, in the art's own coordinates, so the sun and moon
// never land on the words.
let textBlockKey = '';
let textBlockBox = null;

function textBlock() {
  const key = `${el.place.textContent}|${el.cond.textContent}|${el.card.clientWidth}`;
  if (key === textBlockKey) return textBlockBox;
  const card = el.card.getBoundingClientRect();
  if (!card.width) return null;
  const k = W / card.width;
  const pr = el.place.getBoundingClientRect();
  const cr = el.cond.getBoundingClientRect();
  textBlockKey = key;
  textBlockBox = {
    x0: (Math.min(pr.left, cr.left) - card.left) * k - 4,
    y0: (pr.top - card.top) * k - 4,
    x1: (Math.max(pr.right, cr.right) - card.left) * k + 6,
    y1: (cr.bottom - card.top) * k + 4,
  };
  return textBlockBox;
}

// ---------------------------------------------------------------- install + updates

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.navigator.standalone === true
  );
}

// INSTALL hands over the Android build. The current version and filename live in
// /download/latest.json, so this button can never point at an old file.
let apkUrl = null;

async function currentApk() {
  if (apkUrl) return apkUrl;
  try {
    const res = await fetch('/download/latest.json', { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      if (j && typeof j.file === 'string' && j.file.endsWith('.apk')) apkUrl = j.file;
    }
  } catch {}
  return apkUrl;
}

el.install.addEventListener('click', async () => {
  const url = await currentApk();
  window.location.href = url || '/download';
});

if (isStandalone()) el.install.hidden = true;

const canUseSW =
  'serviceWorker' in navigator &&
  (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname));

let reloading = false;

if (canUseSW) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      if (reg.waiting && navigator.serviceWorker.controller) el.update.hidden = false;
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing;
        if (!sw) return;
        sw.addEventListener('statechange', () => {
          if (sw.state === 'installed' && navigator.serviceWorker.controller) el.update.hidden = false;
        });
      });
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) location.reload();
      });
    } catch {
      /* no service worker: the page still works online */
    }
  });
}

el.update.addEventListener('click', async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg || !reg.waiting) return location.reload();
  reloading = true;
  el.update.hidden = true;
  reg.waiting.postMessage('SKIP_WAITING');
});

window.addEventListener('online', () => {
  if (source !== 'live') refresh();
});

// ---------------------------------------------------------------- boot

loadWeather().then((d) => {
  data = d;
  selected = FORCE_HOUR ?? d.nowHour ?? 12;
  if (FORCE_HOUR == null) {
    intro = { active: true, from: 0, to: selected, start: performance.now() };
    selected = 0;
  }
  updateStatus();
  requestAnimationFrame(frame);
});

