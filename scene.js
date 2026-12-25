// The whole card is drawn into a single tonal buffer at low resolution, then
// mapped to a five-tone ramp through a Bayer dither. Everything (sky, hills,
// lake, cabin, rain, stars, temperature digits, hourly bars, knob) lives in that
// one buffer, so the whole card shares one grain.

export const W = 220;
export const H = 220;

const HORIZON = 106; // waterline
const WATER_BOTTOM = 158; // where the water panel darkens into the chart strip

export const GEO = {
  chartX0: 10,
  chartX1: 210,
  baseY: 190,
  maxBar: 32,
  barW: 5,
  knobR: 8,
};

const BAYER = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
].map((v) => (v + 0.5) / 64);

const GLYPHS = {
  '0': ['.1111.', '111111', '11..11', '11..11', '11..11', '11..11', '11..11', '11..11', '111111', '.1111.'],
  '1': ['..11..', '.111..', '1111..', '..11..', '..11..', '..11..', '..11..', '..11..', '111111', '111111'],
  '2': ['.1111.', '111111', '11..11', '....11', '...111', '..111.', '.111..', '111...', '111111', '111111'],
  '3': ['.1111.', '111111', '....11', '....11', '..1111', '..1111', '....11', '....11', '111111', '.1111.'],
  '4': ['...111', '..1111', '.11.11', '11..11', '11..11', '111111', '111111', '....11', '....11', '....11'],
  '5': ['111111', '111111', '11....', '11....', '11111.', '111111', '....11', '....11', '111111', '.1111.'],
  '6': ['..1111', '.11111', '11....', '11....', '11111.', '111111', '11..11', '11..11', '111111', '.1111.'],
  '7': ['111111', '111111', '....11', '...11.', '...11.', '..11..', '..11..', '.11...', '.11...', '.11...'],
  '8': ['.1111.', '111111', '11..11', '11..11', '.1111.', '111111', '11..11', '11..11', '111111', '.1111.'],
  '9': ['.1111.', '111111', '11..11', '11..11', '111111', '.11111', '....11', '....11', '.11111', '.1111.'],
  '-': ['......', '......', '......', '.1111.', '.1111.', '......', '......', '......', '......', '......'],
};

const DEGREE = ['.11.', '1..1', '1..1', '.11.'];

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function vnoise(x, seed) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash2(i, seed) * (1 - u) + hash2(i + 1, seed) * u;
}

function fbm(x, seed, oct = 4) {
  let v = 0;
  let a = 1;
  let f = 1;
  let tot = 0;
  for (let o = 0; o < oct; o++) {
    v += a * vnoise(x * f, seed + o * 17);
    tot += a;
    a *= 0.5;
    f *= 2.07;
  }
  return v / tot;
}

function set(buf, x, y, tone) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  buf[y * W + x] = tone;
}

function add(buf, x, y, tone) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = y * W + x;
  buf[i] = Math.min(1, buf[i] + tone);
}

function rect(buf, x0, y0, x1, y1, tone) {
  for (let y = Math.round(y0); y < Math.round(y1); y++) {
    for (let x = Math.round(x0); x < Math.round(x1); x++) set(buf, x, y, tone);
  }
}

// --- sky ---------------------------------------------------------------------

const SKY = {
  mist: [0.28, 0.60],
  clear: [0.20, 0.60],
  cloudy: [0.28, 0.52],
  rain: [0.14, 0.32],
  thunder: [0.10, 0.26],
  snow: [0.22, 0.46],
  sunset: [0.08, 0.72],
  night: [0.02, 0.16],
};

function skyTone(state, y, night) {
  const [top, hor] = SKY[state] || SKY.clear;
  const t = Math.min(1, Math.max(0, y / HORIZON));
  let tone = top + (hor - top) * Math.pow(t, 2.6);
  if (night) tone *= 0.62;
  return tone;
}

// --- terrain -----------------------------------------------------------------

const PEAKS_FAR = [
  { x: 30, h: 38, w: 56 },
  { x: 84, h: 56, w: 60 },
  { x: 134, h: 42, w: 52 },
  { x: 190, h: 30, w: 46 },
];
const PEAKS_NEAR = [
  { x: 14, h: 20, w: 44 },
  { x: 66, h: 28, w: 42 },
  { x: 120, h: 18, w: 46 },
  { x: 176, h: 24, w: 42 },
];

function ridgeTop(x, peaks, base, jitter, seed) {
  let h = 0;
  for (const p of peaks) {
    const d = Math.abs(x - p.x) / p.w;
    if (d < 1) h = Math.max(h, p.h * Math.pow(1 - d, 1.1));
  }
  return base - h - jitter * (fbm(x * 0.055, seed, 3) - 0.5) - jitter * 0.5 * (fbm(x * 0.15, seed + 4, 2) - 0.5);
}

function drawMountains(buf, state, night) {
  const hor = skyTone(state, HORIZON - 2, night);
  const layers = [
    { peaks: PEAKS_FAR, base: HORIZON + 2, jitter: 11, seed: 3, tone: 0.24, cap: 0.06 },
    { peaks: PEAKS_NEAR, base: HORIZON + 1, jitter: 8, seed: 11, tone: 0.10, cap: 0.03 },
  ];
  for (const L of layers) {
    let prevTop = ridgeTop(0, L.peaks, L.base, L.jitter, L.seed);
    for (let x = 0; x < W; x++) {
      const top = ridgeTop(x, L.peaks, L.base, L.jitter, L.seed);
      const slope = top - prevTop;
      prevTop = top;
      const face = slope > 0.4 ? 0.05 : slope < -0.4 ? -0.045 : 0;
      const height = HORIZON - top;
      for (let y = Math.round(top); y < HORIZON + 2; y++) {
        const up = height > 0 ? 1 - (y - top) / height : 0;
        const tone = Math.min(0.96, hor + L.tone + face + L.cap * up * up);
        set(buf, x, y, tone);
      }
    }
  }
}

function pine(buf, x, baseY, h, tone) {
  const w = Math.max(1, Math.round(h * 0.34));
  for (let i = 0; i < h; i++) {
    const half = Math.max(0, Math.round(((i + 1) / h) * w));
    for (let dx = -half; dx <= half; dx++) set(buf, x + dx, baseY - i, tone);
  }
}

function drawTreeline(buf, state, night) {
  const tone = night ? 0.015 : 0.025;
  for (let x = -2; x < W + 2; x += 2) {
    const h = 4 + Math.round(7 * hash2(x * 3.1, 11) + 4 * fbm(x * 0.08, 5, 2));
    if (hash2(x, 3) > 0.86) continue;
    pine(buf, x, HORIZON, h, tone);
  }
  for (let x = -2; x < W + 2; x += 3) {
    const h = 2 + Math.round(4 * hash2(x * 1.7, 29));
    pine(buf, x, HORIZON, h, tone);
  }
}

function drawCabin(buf, night) {
  const x0 = 152;
  const y0 = 90;
  const w = 15;
  const h = 11;
  rect(buf, x0, y0, x0 + w, y0 + h, 0.03);
  for (let i = 0; i < 7; i++) {
    rect(buf, x0 - 2 + i, y0 - i, x0 + w + 2 - i, y0 - i + 1, 0.015);
  }
  const win = night ? 1 : 0.7;
  rect(buf, x0 + 2, y0 + 3, x0 + 5, y0 + 6, win);
  rect(buf, x0 + 9, y0 + 3, x0 + 12, y0 + 6, win);
  rect(buf, x0 + 6, y0 + 7, x0 + 8, y0 + h, 0.01);
}

function drawWater(buf, state, night, sunX, sunY, t) {
  const hor = skyTone(state, HORIZON - 1, night);
  for (let y = HORIZON; y < WATER_BOTTOM; y++) {
    const depth = (y - HORIZON) / (WATER_BOTTOM - HORIZON);
    for (let x = 0; x < W; x++) {
      let tone = hor * (0.86 - depth * 0.26);
      // horizontal ripple bands
      const ripple = fbm(x * 0.018 + t * 0.05, y * 1.7, 3);
      tone += (ripple - 0.5) * 0.14;
      // the far shore and hills mirrored in the water
      const mirrorTop = ridgeTop(x, PEAKS_NEAR, HORIZON + 1, 4, 11);
      const mirroredY = HORIZON - (y - HORIZON) * 0.9;
      if (mirroredY < HORIZON && mirroredY > mirrorTop - 6) tone -= 0.10 * (1 - depth * 0.5);
      if (state === 'rain' || state === 'thunder') tone += (fbm(x * 0.3, 33 + y, 2) - 0.5) * 0.12;
      if (sunY < HORIZON) {
        const dx = Math.abs(x - sunX);
        const spread = 10 + depth * 40;
        if (dx < spread) tone += 0.24 * (1 - dx / spread) * (1 - depth * 0.4);
      }
      set(buf, x, y, Math.max(0, Math.min(1, tone)));
    }
  }
  for (let y = WATER_BOTTOM; y < H; y++) {
    const tone = hor * 0.3 - (y - WATER_BOTTOM) * 0.0016;
    for (let x = 0; x < W; x++) set(buf, x, y, Math.max(0, tone));
  }
}

function drawForeground(buf, night) {
  const tone = night ? 0.01 : 0.015;
  for (let x = 0; x < W; x++) {
    const edge = Math.min(x, W - x) / 26;
    if (edge > 1) continue;
    const h = (1 - edge) * 22 + 3 * hash2(x, 51);
    for (let y = H - Math.round(h); y < H; y++) set(buf, x, y, tone);
    if (edge < 0.85 && hash2(x, 7) > 0.5) pine(buf, x, H - 1, Math.round(h * 0.85), tone);
  }
}

function drawBirds(buf, t) {
  const marks = [[58, 62], [70, 54], [82, 66]];
  for (const [bx, by] of marks) {
    const wob = Math.round(Math.sin(t * 1.4 + bx) * 1);
    set(buf, bx, by + wob, 0.05);
    set(buf, bx - 1, by - 1 + wob, 0.05);
    set(buf, bx + 1, by - 1 + wob, 0.05);
    set(buf, bx - 2, by - 1 + wob, 0.05);
    set(buf, bx + 2, by - 1 + wob, 0.05);
  }
}


// The place and condition sit in the sky's top left. The sun and moon sweep right
// across the whole sky, so at some hours they would land on top of the words. Move
// the disc below the text block, or past its right edge when there is no room below.
function clearOfText(x, y, r, avoid) {
  if (!avoid) return { x, y };
  const pad = r + 6;
  const hits = x + pad > avoid.x0 && x - pad < avoid.x1 && y + pad > avoid.y0 && y - pad < avoid.y1;
  if (!hits) return { x, y };
  const below = avoid.y1 + pad;
  if (below < 122) return { x, y: below };
  return { x: Math.min(W - pad, avoid.x1 + pad), y };
}

function drawSun(buf, x, y, r, glow) {
  const R = Math.round(r * 2.6);
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const px = Math.round(x + dx);
      const py = Math.round(y + dy);
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= r) set(buf, px, py, 1);
      else if (d < r * 2.5) add(buf, px, py, glow * Math.pow(1 - (d - r) / (r * 1.5), 1.8));
    }
  }
}

function drawMoon(buf, x, y, r) {
  const craters = [
    [-3, -2, 2],
    [2, 2, 1.6],
    [1, -3, 1.2],
  ];
  for (let dy = -r * 2; dy <= r * 2; dy++) {
    for (let dx = -r * 2; dx <= r * 2; dx++) {
      const px = Math.round(x + dx);
      const py = Math.round(y + dy);
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= r) {
        let tone = 1;
        for (const [cxp, cyp, cr] of craters) {
          if (Math.hypot(dx - cxp, dy - cyp) < cr) tone = 0.66;
        }
        set(buf, px, py, tone);
      } else if (d < r * 2.2) {
        add(buf, px, py, 0.12 * Math.pow(1 - (d - r) / (r * 1.2), 1.5));
      }
    }
  }
}

function drawStars(buf, t) {
  for (let i = 0; i < 120; i++) {
    const x = Math.round(hash2(i * 1.7, 2) * W);
    const y = Math.round(hash2(i * 2.3, 9) * (HORIZON - 14));
    const tw = 0.5 + 0.5 * Math.sin(t * 1.6 + i);
    set(buf, x, y, 0.78 + 0.22 * tw);
  }
}

function drawClouds(buf, state, t, density = 1) {
  const blobs = state === 'thunder' ? 5 : 3;
  for (let i = 0; i < blobs; i++) {
    const cx = 40 + hash2(i * 5.1, 4) * 175 + Math.sin(t * 0.05 + i) * 5;
    const cy = 26 + hash2(i * 7.7, 6) * 46;
    const scale = 0.75 + hash2(i * 2.9, 14) * 0.5;
    for (let k = 0; k < 5; k++) {
      const ox = cx + (k - 2) * 10 * scale + hash2(i * 3 + k, 21) * 4;
      const oy = cy - Math.abs(k - 2) * 3 * scale + (hash2(i * 5 + k, 23) - 0.5) * 3;
      const rx = (10 + hash2(i * 7 + k, 25) * 7) * scale;
      const ry = (9 + hash2(i * 11 + k, 27) * 5) * scale;
      for (let y = Math.round(oy - ry * 1.3); y < oy + ry * 1.1; y++) {
        for (let x = Math.round(ox - rx); x < ox + rx; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const nx = (x - ox) / rx;
          const ny = (y - oy) / ry;
          const d = nx * nx + ny * ny;
          if (d > 1.1) continue;
          const edge = 1 - Math.min(1, d / 0.95);
          const n = fbm(x * 0.12 + i * 10 + k, y * 0.12 + i * 3, 3);
          const tone = 0.50 + 0.34 * density * n * edge;
          const idx = y * W + x;
          buf[idx] = Math.max(buf[idx], tone);
        }
      }
    }
  }
}

function drawRain(buf, t, heavy) {
  const count = heavy ? 190 : 110;
  for (let i = 0; i < count; i++) {
    const sx = hash2(i * 1.31, 17) * (W + 40);
    const speed = 100 + hash2(i * 2.7, 19) * 100;
    const y = ((hash2(i * 3.9, 23) * H + t * speed) % (H + 20)) - 10;
    const len = heavy ? 8 : 6;
    for (let k = 0; k < len; k++) add(buf, Math.round(sx - k * 0.7), Math.round(y - k), 0.34);
  }
}

function drawSnow(buf, t) {
  for (let i = 0; i < 90; i++) {
    const x = Math.round((hash2(i * 1.9, 31) * W + Math.sin(t * 0.6 + i) * 4 + W) % W);
    const y = Math.round((hash2(i * 3.7, 37) * H + t * (12 + hash2(i, 41) * 16)) % H);
    set(buf, x, y, 0.95);
  }
}

function drawMist(buf, t) {
  for (let y = 66; y < HORIZON + 6; y++) {
    const band = 1 - Math.abs(y - (HORIZON - 18)) / 44;
    if (band <= 0) continue;
    for (let x = 0; x < W; x++) {
      const n = fbm(x * 0.045 + t * 0.08, y * 0.25 + 3, 3);
      add(buf, x, y, 0.26 * band * n);
    }
  }
}

// --- temperature digits ------------------------------------------------------

function drawGlyph(buf, ch, x0, y0, cell, toneTop) {
  const rows = GLYPHS[ch];
  if (!rows) return;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (rows[r][c] !== '1') continue;
      const tone = toneTop - 0.05 * (c / rows[r].length);
      for (let yy = 0; yy < cell; yy++) {
        for (let xx = 0; xx < cell; xx++) set(buf, x0 + c * cell + xx, y0 + r * cell + yy, tone);
      }
    }
  }
}

function drawDegree(buf, x0, y0, cell) {
  for (let r = 0; r < DEGREE.length; r++) {
    for (let c = 0; c < DEGREE[r].length; c++) {
      if (DEGREE[r][c] !== '1') continue;
      for (let yy = 0; yy < cell; yy++) {
        for (let xx = 0; xx < cell; xx++) set(buf, x0 + c * cell + xx, y0 + r * cell + yy, 1);
      }
    }
  }
}

function drawTemp(buf, text) {
  const cell = 5;
  const chars = text.split('');
  const digitW = 6 * cell;
  const gap = 3;
  const degCell = 3;
  const degW = 4 * degCell;
  const totalW = chars.length * digitW + (chars.length - 1) * gap + gap + degW;
  const x0 = W - 14 - totalW;
  const y0 = 13;
  let x = x0;
  for (const ch of chars) {
    drawGlyph(buf, ch, x, y0, cell, 1);
    x += digitW + gap;
  }
  drawDegree(buf, x, y0 + 4, degCell);
}

// --- hourly bars -------------------------------------------------------------

export function barCenterX(i) {
  const span = GEO.chartX1 - GEO.chartX0;
  return GEO.chartX0 + (span * i) / 23;
}

function barHeight(temps, i) {
  const min = Math.min(...temps);
  const max = Math.max(...temps);
  const norm = 0.26 + 0.74 * ((temps[i] - min) / Math.max(1, max - min));
  return Math.round(norm * GEO.maxBar);
}

function drawBars(buf, f) {
  const { temps, precip, selected, hour } = f;
  for (let i = 0; i < 24; i++) {
    const h = barHeight(temps, i);
    const cx = barCenterX(i);
    const x0 = Math.round(cx - GEO.barW / 2);
    const x1 = x0 + GEO.barW;
    const y0 = GEO.baseY - h;
    const lit = Math.max(0.28, 1 - Math.abs(i - hour) * 0.05);
    const tone = Math.min(0.96, (0.38 + 0.54 * lit) * (i === selected ? 1.05 : 1));
    for (let y = y0; y < GEO.baseY; y++) {
      for (let x = x0; x < x1; x++) {
        const rounded = y === y0 && (x === x0 || x === x1 - 1);
        if (rounded) continue;
        set(buf, x, y, tone);
      }
    }
    if (precip && precip[i] >= 70) {
      const hatchTop = Math.round(y0 + h * 0.32);
      for (let y = hatchTop; y < GEO.baseY; y++) {
        for (let x = x0; x < x1; x++) {
          if ((x + y) % 2 === 0) set(buf, x, y, tone * 0.7);
        }
      }
    }
  }
}

function drawKnob(buf, f) {
  const { selected, temps, state } = f;
  const h = barHeight(temps, selected);
  const cx = Math.round(barCenterX(selected));
  const cy = Math.round(GEO.baseY - h - GEO.knobR - 4);
  const r = GEO.knobR;
  const drop = state === 'rain' || state === 'thunder' || state === 'snow';
  for (let dy = -r * 2; dy <= r * 2; dy++) {
    for (let dx = -r * 2; dx <= r * 2; dx++) {
      let inside = false;
      if (drop) {
        if (dy >= -1) inside = Math.sqrt(dx * dx + Math.max(0, dy) * Math.max(0, dy)) <= r;
        else if (dy > -r * 1.5) inside = Math.abs(dx) <= r * (1 + dy / (r * 1.5));
      } else {
        inside = Math.sqrt(dx * dx + dy * dy) <= r;
      }
      if (inside) set(buf, cx + dx, cy + dy, 1);
    }
  }
  if (state === 'night') {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const d = Math.sqrt((dx - 3) * (dx - 3) + (dy + 2) * (dy + 2));
        if (d <= r * 0.85) set(buf, cx + dx, cy + dy, 0.14);
      }
    }
  }
  return { cx, cy, r };
}

// --- master -----------------------------------------------------------------

export function renderFrame(buf, f) {
  const night = !!f.night;
  const state = f.state;
  const t = f.t || 0;

  for (let y = 0; y < H; y++) {
    const tone = skyTone(state, y, night);
    for (let x = 0; x < W; x++) buf[y * W + x] = tone;
  }

  if (state === 'night') drawStars(buf, t);
  if (state === 'cloudy' || state === 'rain' || state === 'thunder' || state === 'snow') {
    drawClouds(buf, state, t, state === 'cloudy' ? 0.75 : 1);
  }

  const disc = clearOfText(f.sunX, f.sunY, 16, f.avoid);

  if (state !== 'thunder' && state !== 'sunset') {
    if (night) drawMoon(buf, disc.x, disc.y, 9);
    else drawSun(buf, disc.x, disc.y, 9, state === 'mist' ? 0.34 : 0.40);
  }

  drawMountains(buf, state, night);
  drawTreeline(buf, state, night);
  drawWater(buf, state, night, disc.x, disc.y, t);
  drawCabin(buf, night);
  if (state === 'sunset') drawSun(buf, disc.x, disc.y, 13, 0.45);

  if ((state === 'clear' || state === 'mist') && !night) drawBirds(buf, t);
  if (state === 'mist') drawMist(buf, t);
  if (state === 'rain') drawRain(buf, t, false);
  if (state === 'thunder') drawRain(buf, t, true);
  if (state === 'snow') drawSnow(buf, t);

  if (f.flash && f.flash > 0) {
    for (let i = 0; i < buf.length; i++) buf[i] = Math.min(1, buf[i] + f.flash * 0.3);
  }

  drawBars(buf, f);
  drawKnob(buf, f);
  drawForeground(buf, night);
  if (f.tempText) drawTemp(buf, f.tempText);

  // a light grain so the dither reads as halftone rather than flat bands
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      buf[i] = Math.max(0, Math.min(1, buf[i] + (hash2(x * 1.7 + 0.3, y * 1.3 + 0.7) - 0.5) * 0.012));
    }
  }
}

export function dither(buf, ramp, imageData) {
  const data = imageData.data;
  const n = ramp.length - 1;
  for (let y = 0; y < H; y++) {
    const row = (y & 7) << 3;
    for (let x = 0; x < W; x++) {
      const tone = buf[y * W + x];
      const v = Math.max(0, Math.min(1, tone)) * n;
      const i0 = Math.floor(v);
      const f = v - i0;
      const thr = BAYER[row + (x & 7)];
      let idx = i0 + (f > thr ? 1 : 0);
      if (idx > n) idx = n;
      const c = ramp[idx];
      const p = (y * W + x) * 4;
      data[p] = c[0];
      data[p + 1] = c[1];
      data[p + 2] = c[2];
      data[p + 3] = 255;
    }
  }
}

export function mixBuffers(a, b, k) {
  for (let i = 0; i < a.length; i++) a[i] = a[i] * (1 - k) + b[i] * k;
}
