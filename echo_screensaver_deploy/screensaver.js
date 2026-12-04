/*
 * Echo weer-screensaver: clock, date and the weather as a quiet Edo-style landscape.
 *
 * Works two ways (see README.md):
 *  - as a web page (index.html) for Kiosk Satellite's "Website" screensaver: it signs in with the dashboard's own
 *    session (or a token in the URL) and reads Home Assistant over the websocket;
 *  - as a Lovelace card (custom:echo-screensaver-card) for the "Home Assistant-dashboard" screensaver.
 *
 * The scene is computed from the NL Weather (KNMI) sensors: bewolking, zicht, wolkendekhoogte, luchtvochtigheid,
 * windsnelheid, windstoten, windrichting, zonneschijnduur, zonnestraling, temperatuur, temperatuur 10 cm, waarschuwingen,
 * min/max, the KNMI rain nowcast (forecast attribute of "neerslag verwacht") and the weather entity's condition.
 * Clouds printed like a woodblock (cumulus, strung layers, cloud streets, high cloud, a bank on the horizon, an overcast deck),
 * chosen from the measurements; brush lines = wind (from 3 Bft), soft bands = mist and haze. Everything drifts in the wind's
 * direction and surges in gusts. Sun and moon stand where they really are; the land follows the seasons and lying snow.
 *
 * Cost on the Echo: sky, ridges and grain are painted into layers once (again every 2 minutes or when the weather
 * changes); each frame only draws the moving bands and precipitation, capped at 30 fps; nothing draws while hidden.
 */
const VERSION = '1.0.8';
const CACHE_KEY = 'echoScreensaver', CACHE_MAX = 3 * 3600000;   // last known weather, used for the first frame
const loadCache = () => { try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); return c && Date.now() - c.t < CACHE_MAX ? c : null; } catch (e) { return null; } };
const saveCache = (c) => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(Object.assign(c, { t: Date.now() }))); } catch (e) { /* storage blocked */ } };

/* ---------------------------------------------------------------- helpers */
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = (c, a = 1) => `rgba(${c.map(Math.round).join(',')},${a})`;
const lum = (c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
const greyOf = (c, k = 1) => { const l = lum(c) * 255 * k; return [l * 1.01, l, l * 0.96]; };
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (x) => { const t = clamp(x); return t * t * (3 - 2 * t); };
const sm = (a, b, v) => smooth((v - a) / (b - a));                     // smoothstep from a to b (a > b runs downhill)
/* OKLab: a blend between two inks passes through the colours the eye expects, without a muddy or glaring seam */
const toLin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const toSrgb = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
function oklab(c) {
  const [r, g, b] = c.map(toLin), l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => clamp(toSrgb(Math.max(0, v)), 0, 255));
}
/* a smooth curve through key points (monotone cubic, Fritsch-Carlson): it keeps moving through each key instead of resting
   there, so no flat steps and steep edges between them, and it never overshoots a key */
function curve(xs, ys) {
  const n = xs.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b; if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
/* a colour wash through [position, colour] keys, blended in OKLab */
function washOf(keys) {
  const xs = keys.map((k) => k[0]), labs = keys.map((k) => oklab(k[1])), ch = [0, 1, 2].map((j) => curve(xs, labs.map((c) => c[j])));
  return (f) => fromOklab(ch.map((c) => c(f)));
}
const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const vh = (x) => { x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };   // well mixed hash to [0,1)
/* cloud screens (1.0.8): on dry days the clouds are painted screens (a hanging one overhead, a horizon screen in two halves,
   a pack and a near cloud when it is overcast) instead of separate cloud sprites. Rain, snow, storm, fog, a veil of high
   cloud (sluier) and a high cloud base keep the sprite clouds for now. &schermen forces the screens, &oudewolken the sprites */
const QS = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams(''), SCHERM_ON = QS.has('schermen'), SCHERM_OFF = QS.has('oudewolken');
/* periodic value noise: tiles in x with period px (so a screen wraps without a seam) */
const pnoise = (seed) => { const h = (i, j) => { let n = Math.imul(i, 374761393) + Math.imul(j, 668265263) + seed * 1013; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  return (x, y, px) => { const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), m = (i) => ((i % px) + px) % px;
    const a = h(m(x0), y0), b = h(m(x0 + 1), y0), c = h(m(x0), y0 + 1), d = h(m(x0 + 1), y0 + 1); return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy; }; };
const strHash = (t) => { let h = 7; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) % 2147483629; return h + 1; };
const CERULEAN = hex('#5da5d8'), SUNLIGHT = hex('#f0b850'), SHADE = hex('#6f7fa6'), PAPER = hex('#f3e6cc'), INK = hex('#2b2f38'), SLATE = hex('#4d5a68');
const num = (st) => { if (!st) return null; const v = parseFloat(st.state); return Number.isFinite(v) ? v : null; };
const minus = (s) => String(s).replace(/-/g, '−');
const fmt1 = (v) => minus(String(Math.round(v)));

/* ---------------------------------------------------------------- sun and moon (after suncalc, V. Agafonkin) */
const RAD = Math.PI / 180, OBL = RAD * 23.4397;
const toDays = (ms) => ms / 86400000 - 0.5 + 2440588 - 2451545;
const rightAsc = (l, b) => Math.atan2(Math.sin(l) * Math.cos(OBL) - Math.tan(b) * Math.sin(OBL), Math.cos(l));
const declination = (l, b) => Math.asin(Math.sin(b) * Math.cos(OBL) + Math.cos(b) * Math.sin(OBL) * Math.sin(l));
const altitude = (H, phi, dec) => Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
const azimuth = (H, phi, dec) => Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
const sidereal = (d, lw) => RAD * (280.16 + 360.9856235 * d) - lw;
function sunAt(ms, lat, lon) {
  const d = toDays(ms), M = RAD * (357.5291 + 0.98560028 * d);
  const L = M + RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + RAD * 102.9372 + Math.PI;
  const dec = declination(L, 0), H = sidereal(d, -RAD * lon) - rightAsc(L, 0), phi = RAD * lat;
  return { alt: altitude(H, phi, dec) / RAD, az: azimuth(H, phi, dec) / RAD + 180 };
}
function moonAt(ms, lat, lon) {
  const d = toDays(ms), L = RAD * (218.316 + 13.176396 * d), M = RAD * (134.963 + 13.064993 * d), F = RAD * (93.272 + 13.22935 * d);
  const l = L + RAD * 6.289 * Math.sin(M), b = RAD * 5.128 * Math.sin(F);
  const dec = declination(l, b), H = sidereal(d, -RAD * lon) - rightAsc(l, b), phi = RAD * lat;
  return { alt: altitude(H, phi, dec) / RAD, az: azimuth(H, phi, dec) / RAD + 180 };
}
const moonPhase = (ms) => { const p = ((ms - Date.UTC(2000, 0, 6, 18, 14)) / 86400000 / 29.530588) % 1; return p < 0 ? p + 1 : p; };
/* today's sunrise, sunset and highest sun, found once a day by stepping through the day */
function sunDay(ms, lat, lon) {
  const d0 = new Date(ms); d0.setHours(0, 0, 0, 0);
  let rise = null, set = null, max = -90, prev = null;
  for (let m = 0; m <= 1440; m += 5) {
    const t = +d0 + m * 60000, a = sunAt(t, lat, lon).alt;
    if (prev !== null && prev < -0.833 && a >= -0.833) rise = t;
    if (prev !== null && prev >= -0.833 && a < -0.833) set = t;
    max = Math.max(max, a); prev = a;
  }
  return { day: +d0, rise, set, max };
}

/* ---------------------------------------------------------------- finding the sensors */
/* NL Weather names its entities after the location, e.g. sensor.weer_thuis_zicht. Each value is found by its entity id
   suffix, else by its name, among the sensors of that location. Any of them can be set by hand (see README). */
const FIELDS = {
  cloud: [/bewolking$/, /cloud_?cover/],
  vis: [/zicht$/, /visibility/],
  base: [/wolkendekhoogte/, /cloud_?base/],
  hum: [/luchtvochtigheid$/, /humidity$/],
  wind: [/windsnelheid$/, /wind_?speed$/],
  gust: [/windstoten$/, /wind_?gust/],
  dir: [/windrichting_graden/, /windrichting.*grad/, /wind_?(bearing|direction_degrees)/],
  sun10: [/zonneschijnduur/, /sunshine/],
  rad: [/zonnestraling/, /radiation|irradiance/],
  temp: [/_temperatuur$/, /_temperature$/],
  grass: [/^(?!.*grond).*temperatuur_10_cm/, /^(?!.*ground).*temperature_10_cm/],
  code: [/waarschuwingscode/, /warning_?(code|level)|alert_?level/],
  warn: [/_waarschuwingen$/, /_warnings$/],
  max: [/max_temperatuur_vandaag/, /max_temp.*today/],
  min: [/min_temperatuur_vandaag/, /min_temp.*today/],
  maxT: [/max_temperatuur_morgen/, /max_temp.*tomorrow/],
  minT: [/min_temperatuur_morgen/, /min_temp.*tomorrow/],
};
function discover(states, cfg = {}) {
  const ids = Object.keys(states);
  let prefix = cfg.prefix;
  if (!prefix) {
    const rain = ids.filter((id) => /^binary_sensor\..*_(neerslag_verwacht|precipitation_expected)$/.test(id));
    const pick = rain.find((id) => /thuis|home/.test(id)) || rain[0];
    prefix = pick ? pick.replace(/^binary_sensor\./, '').replace(/_(neerslag_verwacht|precipitation_expected)$/, '') : '';
  }
  const own = ids.filter((id) => id.startsWith(`sensor.${prefix}_`));
  const out = { prefix };
  for (const [k, pats] of Object.entries(FIELDS)) {
    if (cfg[k]) { out[k] = cfg[k]; continue; }
    out[k] = pats.map((p) => own.find((id) => p.test(id))).find(Boolean) || null;
  }
  out.rainNow = cfg.rain || ids.find((id) => id === `binary_sensor.${prefix}_neerslag_verwacht` || id === `binary_sensor.${prefix}_precipitation_expected`) || null;
  const w = ids.filter((id) => id.startsWith('weather.'));
  out.weather = cfg.weather || w.find((id) => prefix && id.includes(prefix.replace(/^weer_/, ''))) || w.find((id) => /thuis|home/.test(id)) || w[0] || null;
  return out;
}
const watched = (ids) => [...new Set(Object.entries(ids).filter(([k, v]) => k !== 'prefix' && v).map(([, v]) => v))];

/* ---------------------------------------------------------------- reading the weather */
function readWeather(states, ids, now) {
  const st = (k) => (ids[k] ? states[ids[k]] : null);
  const unit = (k) => ((st(k) || {}).attributes || {}).unit_of_measurement || '';
  const w = ids.weather ? states[ids.weather] : null, wa = (w && w.attributes) || {};
  const kmh = (k, fb, fbUnit) => {
    let v = num(st(k)), u = unit(k);
    if (v === null && fb != null) { v = +fb; u = fbUnit || 'km/h'; }
    if (v === null) return null;
    return /m\/s/.test(u) ? v * 3.6 : /kn/.test(u) ? v * 1.852 : /mph/.test(u) ? v * 1.609 : v;
  };
  const D = {
    cond: w ? w.state : '',
    cloud: num(st('cloud')) ?? wa.cloud_coverage ?? null,
    vis: (() => { let v = num(st('vis')); if (v === null && wa.visibility != null) return /km/.test(wa.visibility_unit || 'km') ? wa.visibility * 1000 : +wa.visibility; return v === null ? null : /km/.test(unit('vis')) ? v * 1000 : v; })(),
    base: num(st('base')),
    hum: num(st('hum')) ?? wa.humidity ?? null,
    wind: kmh('wind', wa.wind_speed, wa.wind_speed_unit),
    gust: kmh('gust', wa.wind_gust_speed, wa.wind_speed_unit),
    dir: num(st('dir')) ?? wa.wind_bearing ?? null,
    sun10: num(st('sun10')),
    rad: num(st('rad')),
    temp: num(st('temp')) ?? wa.temperature ?? null,
    grass: num(st('grass')),
    code: String((st('code') || {}).state || '').toLowerCase(),
    warn: (st('warn') || {}).state || '',
    max: num(st('max')), min: num(st('min')), maxT: num(st('maxT')), minT: num(st('minT')),
    rain: null, rainFrom: null, dryFrom: null,
  };
  /* KNMI nowcast: mm/h per 5 minutes, about two hours ahead; stale when it doesn't reach 100 minutes ahead */
  const f = ids.rainNow && states[ids.rainNow] && states[ids.rainNow].attributes.forecast;
  if (Array.isArray(f) && f.length) {
    const pts = f.map((e) => [Date.parse(e.datetime), Number(e.precipitation) || 0]).filter((e) => !isNaN(e[0])).sort((a, b) => a[0] - b[0]);
    if (pts.length && pts[pts.length - 1][0] >= now + 100 * 60000) {
      const cur = [...pts].reverse().find((e) => e[0] <= now) || pts[0];
      D.rain = cur[1] <= 0.12 ? 0 : cur[1];
      const ahead = pts.filter((e) => e[0] > now);
      if (D.rain >= 0.2) { const dry = ahead.find((e) => e[1] < 0.2); D.dryFrom = dry ? dry[0] : 'later'; }
      else { const wet = ahead.find((e) => e[1] >= 0.2); D.rainFrom = wet ? wet[0] : null; }
    }
  }
  /* without a usable nowcast the condition says roughly how hard it rains */
  if (D.rain === null) D.rain = { pouring: 6, rainy: 1.2, 'lightning-rainy': 4, snowy: 1, 'snowy-rainy': 1.2, hail: 3 }[D.cond] || 0;
  return D;
}

/* ---------------------------------------------------------------- from weather to scene */
const BFT = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
const bft = (k) => { const i = BFT.findIndex((v) => k < v); return i === -1 ? 12 : i; };
const DIRS = ['N', 'NO', 'O', 'ZO', 'Z', 'ZW', 'W', 'NW'];
const dirName = (d) => DIRS[Math.round((((d % 360) + 360) % 360) / 45) % 8];
const hhmm = (ms) => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

function interpret(D, sunAlt, now) {
  const vis = D.vis ?? 30000, hum = D.hum ?? 70, cloud = clamp((D.cloud ?? 0) / 100), wind = D.wind ?? 5, gust = Math.max(D.gust ?? wind, wind);
  const fog = vis < 1000 ? clamp(0.45 + ((1000 - vis) / 1000) * 0.55) : vis < 5000 && hum > 85 ? ((5000 - vis) / 4000) * 0.35 : 0;
  const lowCloud = cloud > 0.6 && D.base != null && D.base < 150;
  const storm = /lightning/.test(D.cond), hail = D.cond === 'hail';
  const t = D.temp ?? 5, wet = D.rain >= 0.12;
  /* ijzel: the weather says rain while it freezes, so the rain freezes on whatever it hits. Drawn as rain, with an ice rim on the crests */
  const rainyCond = /^(rainy|pouring|lightning-rainy)$/.test(D.cond || ''), glaze = wet && !hail && rainyCond && t <= 0;
  const type = !wet ? null : hail ? 'hail' : glaze ? (D.rain < 0.5 ? 'drizzle' : 'rain') : D.cond === 'snowy' || (t <= 0.5 && !rainyCond) ? 'snow'
    : D.cond === 'snowy-rainy' || t <= 2 ? 'sleet' : D.rain < 0.5 ? 'drizzle' : 'rain';
  const intensity = wet ? clamp(Math.log10(1 + D.rain * 3) / 1.4, 0.15, 1) : 0;
  const frost = !type && ((D.grass != null && D.grass < 0) || t <= 0);
  const sunlit = D.sun10 != null ? (D.sun10 > 0 ? clamp(0.35 + (D.sun10 / 10) * 0.65) : clamp((D.rad ?? 0) / 400) * 0.4) : clamp(1 - cloud * 0.9);
  /* a radiant day, as in Hokusai's 'Fine wind, clear morning': shine = how much of the sun's possible light reaches the ground
     (measured radiation against a clear-sky model, Haurwitz), crisp = how clear the air is (visibility). Both mean something
     you would see outside: a deep blue sky overhead, full colours and sharp ridges, sunlight on the slopes that face the sun */
  const sz = Math.sin(Math.max(0, sunAlt) * Math.PI / 180), clearSky = sz > 0.03 ? 1098 * sz * Math.exp(-0.057 / sz) : 0;
  const clearness = D.rad != null && clearSky > 30 ? clamp(D.rad / (clearSky * 0.8)) : sunlit;
  const shine = wet || fog > 0 ? 0 : clamp(Math.min(sunlit, clearness) * clamp(1.15 - cloud * 1.6)) * smooth((sunAlt - 3) / 9);
  const crisp = smooth((vis - 8000) / 22000) * (1 - fog);
  const S = { temp: t, glaze, shine, clearness, crisp, fog: Math.max(fog, lowCloud ? 0.7 : 0), haze: fog > 0 && fog < 0.45, cloud, lowCloud, storm, type, intensity, frost, sunlit,
    wind: wind / 3.6, gust: gust / 3.6, side: D.dir != null && ((D.dir % 360) + 360) % 360 < 180 ? -1 : 1 };
  /* sluier: a veil of high cloud the cloud meter doesn't see. Little cloud is measured, yet much less sunlight reaches the
     ground than the sky should give (measured radiation against the clear-sky model) */
  S.sluier = sunAlt > 8 && cloud < 0.3 && D.rad != null && clearSky > 30 && !wet && fog === 0 ? sm(0.75, 0.45, clearness) : 0;
  const b = bft(wind);
  /* buien: precipitation from a broken sky (under 70% cover, where the scene still shows separate clouds) instead of a grey deck.
     Storm and its grades as the KNMI names them, from 9 Bft. Laaghangende bewolking: a cloud base under 150 m, seen as mist */
  const showers = wet && D.cloud != null && cloud < 0.7;
  S.cond = storm ? 'Onweer' : b >= 9 ? ['Storm', 'Zware storm', 'Zeer zware storm', 'Orkaan'][Math.min(3, b - 9)] : glaze ? 'IJzel'
    : hail ? (showers ? 'Hagelbuien' : 'Hagel') : type === 'snow' ? (showers ? 'Sneeuwbuien' : D.rain > 2 ? 'Zware sneeuw' : 'Sneeuw') : type === 'sleet' ? 'Natte sneeuw'
    : showers ? (D.rain > 5 ? 'Zware buien' : 'Buien')
    : type === 'drizzle' ? 'Motregen' : type === 'rain' ? (D.rain > 5 ? 'Zware regen' : D.rain > 1 ? 'Regen' : 'Lichte regen')
    : vis < 1000 ? 'Mist' : lowCloud ? 'Laaghangende bewolking' : fog > 0 ? 'Nevel' : cloud >= 0.85 ? 'Bewolkt' : cloud >= 0.4 ? 'Half bewolkt'
    : sunAlt < -3 ? (frost ? 'Helder, vorst' : 'Helder') : cloud >= 0.15 ? 'Licht bewolkt' : S.sluier > 0.3 ? 'Zonnig met sluierbewolking' : 'Zonnig';
  const evening = new Date(now).getHours() >= 18;
  S.note = type && D.dryFrom ? (D.dryFrom === 'later' ? 'nog zeker 2 uur nat' : `droog vanaf ${hhmm(D.dryFrom)}`)
    : !type && D.rainFrom ? `${t <= 1 ? 'neerslag' : 'regen'} vanaf ${hhmm(D.rainFrom)}`
    : vis < 5000 ? `zicht ${vis < 1000 ? Math.round(vis / 10) * 10 + ' m' : (vis / 1000).toFixed(1).replace('.', ',') + ' km'}`
    : b >= 4 ? `wind ${b} Bft ${D.dir != null ? dirName(D.dir) : ''}`.trim() + (bft(gust) >= 7 ? `, stoten ${bft(gust)}` : '')
    : frost && D.grass != null ? `aan de grond ${fmt1(D.grass)}°`
    : evening && D.maxT != null ? `morgen ${fmt1(D.maxT)}°` + (D.minT != null ? ` · ${fmt1(D.minT)}°` : '')
    : D.max != null ? `max ${fmt1(D.max)}°` + (D.min != null ? ` · min ${fmt1(D.min)}°` : '') : '';
  const code = { geel: 'geel', yellow: 'geel', oranje: 'oranje', orange: 'oranje', rood: 'rood', red: 'rood' }[D.code] || null;
  S.code = code;
  if (code && D.warn && !/^(geen|none|unknown|unavailable)$/i.test(D.warn)) S.note = D.warn.length > 32 ? D.warn.slice(0, 30) + '…' : D.warn;
  return S;
}

/* ---------------------------------------------------------------- colours */
const SKY = [
  [-18, ['#0d1017', '#151a23', '#1e2430']],
  [-6, ['#1f2a40', '#33435f', '#6b6f86']],
  [0, ['#3d4660', '#9a7a78', '#e2955e']],
  [4, ['#8c9fae', '#e6d2ad', '#ecbf8c']],
  [9, ['#97b0be', '#eae6d6', '#f2e6c9']],
].map(([e, c]) => [e, c.map(hex)]);
function skyFor(e) {
  if (e <= SKY[0][0]) return SKY[0][1];
  for (let i = 1; i < SKY.length; i++) if (e <= SKY[i][0]) { const t = (e - SKY[i - 1][0]) / (SKY[i][0] - SKY[i - 1][0]); return SKY[i][1].map((c, j) => mix(SKY[i - 1][1][j], c, t)); }
  return SKY[SKY.length - 1][1];
}
const HILLS = {
  day: ['#a7b29c', '#869166', '#56603a'], grey: ['#9a978a', '#77755f', '#4f4f3d'],
  wet: ['#46505c', '#353d48', '#252a33'], snow: ['#e4e7e9', '#c3cad1', '#99a3ae'], fog: ['#b9b8ae', '#a09f95', '#83837a'],
  night: ['#232833', '#1a1e26', '#121419'],
};
/* the seasons in the landscape, like the months in a village game, read as Dutch country in a woodblock print:
   far ridge = the tree line on the horizon, middle ridge = woods and hedgerows, near ridge = meadow.
   The meadow stays green all year (only dulled in winter and parched in a dry August); the woods carry the seasons:
   bare and grey-brown in winter, moegi in spring, deep matsuba green in summer, autumn colour in late October.
   The far ridge takes the soft blue-green of distance in summer, as Hiroshige paints far hills: clear, yet far away.
   A slow shift day by day between keyframes (day of year; shifted half a year south of the equator) */
const SEASONS = [
  [15, ['#a3a497', '#7b7a62', '#56633e'], 'winter: kale bomen grijsbruin, het weiland dof groen'],
  [46, ['#a2a397', '#79785f', '#53613c'], 'februari: het kaalst en natst'],
  [84, ['#9fb3a3', '#848a62', '#5f733a'], 'eind maart: knoppen, het gras wordt groener'],
  [115, ['#a5c299', '#8fae58', '#5f8434'], 'eind april: jong blad, moegi-groen'],
  [134, ['#9fc49b', '#86b04c', '#5b902f'], 'half mei: het frisste, sappigste groen van het jaar'],
  [158, ['#93bd9b', '#74a049', '#4f7e2e'], 'juni: vol en nog sappig groen'],
  [196, ['#8bb29d', '#66804a', '#475f2d'], 'juli: diep matsuba-groen'],
  [227, ['#9fb498', '#71804b', '#687238'], 'augustus: het weiland verdroogt strogeel'],
  [263, ['#92b09c', '#6c7e48', '#536a31'], 'september: na de regen weer groen'],
  [293, ['#a7b08e', '#7b8049', '#566a33'], 'oktober: het bos verkleurt, het weiland blijft groen'],
  [324, ['#a4a895', '#7c785a', '#55663a'], 'november: het blad valt'],
  [354, ['#a3a497', '#7b7a61', '#56633e'], 'december: kaal en nat'],
].map(([d, c, n]) => [d, c.map(hex), n]);
/* seasonal accents (sakura, heidebloei, momiji), each on one ridge, as in a woodblock series of the seasons. Each swells and fades over a few weeks
   (day of year: start, peak, end). Momiji starts orange (kaki) and deepens to red (beni) at its peak; sakura follows the
   Dutch cherry blossom, at its best in the first half of April */
/* Each accent paints its ridge top to bottom (grad: crest, middle, foot), the way a printer wipes a bokashi across the block:
   blossom deepest pink along the crest, paling to a soft haze below; autumn woods red at the crowns, orange, then gold lower down.
   drift: when there is wind, a few petals or leaves are carried across the scene (only while the accent is strong) */
const ACCENTS = [
  /* momiji: begin okt tot eind nov, top rond 2 nov. Gold carries the woods, as in a Dutch autumn (beech, oak, birch) and in the
     prints; amber at the crowns rather than red, so nothing shouts. Gold in mid October, amber to gold at the peak, copper
     in late November (the beech).
     The bokashi is fitted to the part you see, from the crest down to where the ridge in front covers it */
  { ridge: 1, col: hex('#cf6a2e'), col2: hex('#c4552b'), from: 282, peak: 306, to: 332, max: 0.8,
    stages: { early: ['#c9922e', '#d9aa40', '#e4c260'].map(hex), peak: ['#c46a2c', '#d98e34', '#e4b04a'].map(hex), late: ['#9a5a2c', '#b0743a', '#c4924a'].map(hex) },
    drift: { kind: 'leaf', cols: [hex('#c2602a'), hex('#d98e34'), hex('#e4b04a')] } },
  { ridge: 0, col: hex('#dca174'), col2: hex('#d98a72'), from: 285, peak: 308, to: 334, max: 0.72, gk: 0.7,   // momiji in the distance: hazy ochre-gold, so the woods in front carry the colour
    grad: [hex('#c99a78'), hex('#d3ae86'), hex('#dcc29a')] },
  /* sakura and heather: buds that open almost all at once, so they come up within days, stay full for a while and then fade
     slowly; about three weeks in all (hold: days at full bloom after the peak). The petals blow most after full bloom
     (hanafubuki), not at it: driftAfter */
  { ridge: 0, col: hex('#e8c3c6'), from: 99, peak: 102, hold: 7, to: 120, max: 0.8, driftAfter: true,   // sakura: 10 april tot 1 mei, vol 13-20 april
    grad: [hex('#d98b9e'), hex('#e9bfc5'), hex('#f3e0dd')],
    drift: { kind: 'petal', cols: [hex('#f6e4e4'), hex('#efc9cf'), hex('#e6aab6')] } },
  { ridge: 2, col: hex('#a3789a'), from: 229, peak: 233, hold: 5, to: 250, max: 0.18,                 // heidebloei: ca. 18 aug tot 8 sep, vol rond 22-27 aug
    crest: hex('#94658f'), crestK: 0.95, band: true },                                                // a purple crest fading down into the grass, as on the Veluwe
];
function accentAt(a, doy) {
  if (doy <= a.from || doy >= a.to) return 0;
  const end = a.peak + (a.hold || 0);
  if (doy >= a.peak && doy <= end) return a.max;
  const t = doy < a.peak ? (doy - a.from) / (a.peak - a.from) : (a.to - doy) / (a.to - end);
  return a.max * t * t * (3 - 2 * t);
}
/* how many petals blow: few while the blossom opens, more as it matures, most in the first part of the fade, then fewer */
function driftAt(a, doy, rel) {
  if (!a.driftAfter) return rel;
  const end = a.peak + (a.hold || 0);
  if (doy < a.peak) return rel * 0.4;
  if (doy <= end) return 0.5 + 0.5 * (doy - a.peak) / Math.max(1, a.hold);
  return 1 - smooth(((doy - end) / (a.to - end) - 0.4) / 0.6);
}
/* the clear daytime sky through the year (top, middle, horizon). These are the colours of a cloudless day; grey days get
   their grey from the cloud layer on top, so the season's own colour only shows when the sky is really clear.
   Winter: the rare clear winter day, a crisp, icy light blue with a cool, clean horizon. Spring: clear and a little cyan
   after the showers. Summer: the deepest blue at the top with a warm hazy horizon. Autumn: clear blue a touch softer than summer, golden low-sun horizon (grey days come from the cloud layer).
   Only the daytime sky; dawn, dusk and night keep their own colours */
const ICY = ['#86b4d3', '#e3edf1', '#f0f3ef'].map(hex);
const SKIES = [
  [15, ['#8cb6d0', '#e5edec', '#eff1ea']],
  [105, ['#8db2c8', '#e8e9dc', '#f0e8cf']],
  [196, ['#7fa4c6', '#e6e6d8', '#f3e5c6']],
  [288, ['#84a8c6', '#e8e7d7', '#f2e4c8']],
].map(([d, c]) => [d, c.map(hex)]);
function dayOfYear(ms, lat = 52) {
  const d0 = new Date(ms), start = new Date(d0.getFullYear(), 0, 1);
  const doy = (ms - start) / 864e5 + (lat < 0 ? 182.5 : 0); return ((doy % 365) + 365) % 365;
}
function seasonSky(ms, lat = 52) {
  const doy = dayOfYear(ms, lat);
  for (let i = 0; i < SKIES.length; i++) {
    const a = SKIES[i], b = SKIES[(i + 1) % SKIES.length], da = a[0], db = b[0] > da ? b[0] : b[0] + 365, x = doy < da ? doy + 365 : doy;
    if (x >= da && x <= db) { const t = (x - da) / (db - da), k = t * t * (3 - 2 * t); return a[1].map((c, j) => mix(c, b[1][j], k)); }
  }
  return SKIES[0][1];
}
function seasonHills(ms, lat = 52, extra = []) {
  const d0 = new Date(ms), start = new Date(d0.getFullYear(), 0, 1);
  let doy = (ms - start) / 864e5 + (lat < 0 ? 182.5 : 0); doy = ((doy % 365) + 365) % 365;
  for (let i = 0; i < SEASONS.length; i++) {
    const a = SEASONS[i], b = SEASONS[(i + 1) % SEASONS.length], da = a[0], db = b[0] > da ? b[0] : b[0] + 365, x = doy < da ? doy + 365 : doy;
    if (x >= da && x <= db) {
      const t = (x - da) / (db - da), k = t * t * (3 - 2 * t), base = a[1].map((c, j) => mix(c, b[1][j], k));
      base.crest = [null, null, null]; base.grad = [null, null, null]; base.drift = null;
      for (const ac of ACCENTS.concat(extra)) {
        const a = accentAt(ac, doy); if (a <= 0) continue;
        const c = ac.col2 ? mix(ac.col, ac.col2, clamp((doy - ac.from) / (ac.peak - ac.from))) : ac.col, rel = a / ac.max;
        base[ac.ridge] = mix(base[ac.ridge], c, a);
        if (ac.crest) base.crest[ac.ridge] = { col: ac.crest, a: rel * ac.crestK, band: !!ac.band };
        if (ac.stages) {          // the colours move with the season: early, peak, late
          const ph = clamp((doy - ac.from) / (ac.peak - ac.from)), lt = clamp((doy - ac.peak) / (ac.to - ac.peak)), S3 = ac.stages;
          const cols = doy < ac.peak ? S3.early.map((c, j) => mix(c, S3.peak[j], smooth(ph * 1.3 - 0.2))) : S3.peak.map((c, j) => mix(c, S3.late[j], smooth(lt * 1.2)));
          base.grad[ac.ridge] = { cols, a: rel, fit: true };
          base[ac.ridge] = mix(base[ac.ridge], cols[1], a * 0.5);
        } else if (ac.grad) base.grad[ac.ridge] = { cols: ac.col2 ? [mix(ac.col, ac.grad[0], clamp((doy - ac.from) / (ac.peak - ac.from))), ac.grad[1], ac.grad[2]] : ac.grad, a: rel * (ac.gk || 1) };
        if (ac.drift) { const da = driftAt(ac, doy, rel); if (!base.drift || da > base.drift.a) base.drift = { ...ac.drift, a: da }; }
      }
      return base;
    }
  }
  return SEASONS[0][1];
}
/* snow on the ground: a small snowpack in mm of water. Snowfall adds to it, mild air and rain melt it. The pack is
   rebuilt from Home Assistant's history of the last three days when the page starts, then kept up to date live.
   Snow only lies when it snows, or has snowed recently and not yet thawed. Snow that stays turns the land white, as it
   does in the Netherlands from about a centimetre; the white caps on the crests belong to the moments in between: the first
   flakes and the last of a thaw. Wet snow that melts as it lands doesn't lie: it only greys the land a little while it falls. */
/* a glow around the sun or moon that fades out without an edge: the light falls off along (1 - t)^2.5, so it has no visible rim where it ends */
function glow(X, x, y, r0, r1, rgb, a) {
  if (a < 0.004) return; const g = X.createRadialGradient(x, y, r0, x, y, r1);
  for (let k = 0; k <= 10; k++) { const t = k / 10; g.addColorStop(t, css(rgb, a * Math.pow(1 - t, 2.5))); }
  X.fillStyle = g; X.fillRect(x - r1, y - r1, r1 * 2, r1 * 2);
}
const SUN_LIGHT = hex('#ffecc8');                      // the summer sun leans a little towards this light cream
const SNOW_MIN = 0.1, SNOW_FULL = 1;                   // mm water: below MIN nothing lies; from FULL (about 1 cm of snow) everything is white
function snowHour(swe, cond, temp, mmh, h = 1) {      // h: length of the step in hours; mmh: measured snowfall (mm/h), if known
  const t = temp == null ? 0 : temp;
  if (cond === 'snowy' || (cond === 'snowy-rainy' && t <= 0.5)) swe +=   /* wet snow only stays on frozen ground */ h * (mmh != null ? mmh : cond === 'snowy' ? 1 : 0.4);
  if (t > 0.5) swe -= h * 0.12 * t;                                                          // thaw, about 3 mm a day per degree
  if (t > 0 && /rainy|pouring/.test(cond || '') && cond !== 'snowy-rainy') swe -= h * 0.4;   // rain on snow
  return Math.max(0, Math.min(30, swe));
}
function snowFromHistory(h, ids, now) {
  const series = (id) => (h[id] || []).map((x) => [x.lu ? x.lu * 1000 : Date.parse(x.last_changed || x.last_updated || 0), x.s ?? x.state]).sort((a, b) => a[0] - b[0]);
  const cond = series(ids.weather), temp = series(ids.temp).map(([t, v]) => [t, parseFloat(v)]).filter(([, v]) => isFinite(v));
  if (!cond.length) return null;
  const at = (arr, t) => { let v = null; for (const [ts, x] of arr) { if (ts > t) break; v = x; } return v; };
  let swe = 0;
  for (let t = now - 72 * 36e5; t <= now; t += 36e5) swe = snowHour(swe, at(cond, t), at(temp, t));
  return swe;
}
const cover = (swe) => clamp(((swe || 0) - SNOW_MIN) / (SNOW_FULL - SNOW_MIN));

/* twilight as in a woodblock print: a band of colour wiped along the horizon (ichimonji bokashi), fading up into the paper,
   with a deeper blue at the top edge. Evening: the beni-pink afterglow (yuyake), deepest just after sunset. Morning: a lighter,
   calmer apricot and gold, so dawn and dusk are told apart at a glance. Only where the horizon is clear */
const DUSK = { band: hex('#e5777b'), upper: hex('#f0b4a6'), top: hex('#27355a'), k: 0.85 };
const DAWN = { band: hex('#eeb37c'), upper: hex('#f4d9b2'), top: hex('#4c6189'), k: 0.6 };
/* each season its own hour, after Sei Shonagon's Pillow Book: in spring the dawn, the sky slowly lightening above the
   hills with thin purplish clouds; in autumn the evening, the sun low over the ridges. So the dawn turns a little rosier
   with a hint of purple around April, and the evening glow is fuller and a deeper beni in October and November.
   Small shifts on top of the real sky: the rest of the year twilight stays as it is */
const TWI_SEASON = {
  dusk: { from: 262, peak: 305, to: 345, max: 1, band: hex('#de6372'), upper: hex('#efaaa4'), top: hex('#242f56'), k: 0.95 },
  dawn: { from: 68, peak: 105, to: 140, max: 1, band: hex('#eca585'), upper: hex('#eed0cc'), top: hex('#565c8e'), k: 0.7 },
};
const snowFadeK = (l) => 1 - 0.5 * clamp(l);
function palette(S, e, season, lying = 0, sSky = null, pm = false, doy = null) {
  const day = clamp((e + 6) / 16), wet = S.type && S.type !== 'snow' ? S.intensity : 0, oc = Math.pow(S.cloud, 1.5);
  let sky = skyFor(e);
  if (sSky) { const k = smooth((e - 3) / 6); sky = sky.map((c, j) => mix(c, sSky[j], k)); }   // the season's daytime sky, once the sun is up
  /* a clear, cold day in any season gets the icy light blue too: the colder and clearer, the more */
  const icy = clamp((4 - (S.temp ?? 8)) / 8) * clamp(1 - S.cloud * 2.5) * clamp((e + 2) / 8) * 0.6;
  if (icy > 0) sky = sky.map((c, j) => mix(c, ICY[j], icy));
  /* a radiant day: a clearer, more saturated blue overhead (not darker: a darker blue reads as dull) and a warm, luminous
     paper glow towards the horizon, so the whole sky is high in key, like a print on fresh paper */
  if (S.shine > 0) { sky[0] = mix(sky[0], CERULEAN, S.shine * 0.55); sky[1] = mix(sky[1], hex('#d6e6ee'), S.shine * 0.25); sky[2] = mix(sky[2], hex('#f8ecd2'), S.shine * 0.35); }
  sky = sky.map((c) => mix(c, greyOf(c, 0.98), oc * 0.82));
  if (wet || S.storm) sky = sky.map((c) => mix(c, SLATE.map((v) => v * (0.45 + 0.55 * day)), 0.45 + wet * 0.35 + (S.storm ? 0.15 : 0)));
  if (S.type === 'snow' || S.type === 'sleet') sky = sky.map((c) => mix(c, mix(greyOf(c, 1), hex('#b8c2cc').map((v) => v * (0.35 + 0.65 * day)), 0.4), 0.7));
  if (S.fog) sky = sky.map((c) => mix(c, greyOf(c, 1.04), S.fog * 0.8));
  /* the land is in full daylight from about 4 degrees of sun; only in twilight does it sink towards the night colours */
  const lit = clamp((e + 5) / 9);
  const glow = clamp(1 - (e - 2) / 7) * (1 - oc) * (1 - wet) * (1 - (S.fog || 0)), falling = S.type === 'snow' ? 0.55 + 0.45 * S.intensity : S.type === 'sleet' ? 0.35 : 0;
  /* every land colour (ridge, crest tint, accent gradient, drifting petals and leaves) goes through the same light and weather */
  const ck = (S.crisp || 0) * (1 - oc) * (1 - wet) * lit;
  const land = (c, i) => {
    const snowy = Math.max(falling, clamp(1.3 * lying - 0.1 * i));                  // a thin layer whitens the far ridge first
    /* low sun: warm golden light on the slopes (more red, less blue, a little lighter), only where the sun gets through */
    if (glow > 0) c = mix(c, [Math.min(255, c[0] * 1.26 + 14), Math.min(255, c[1] * 1.08 + 6), c[2] * 0.7], glow * (0.8 - 0.15 * i));
    /* clouds and rain don't wash the colour out of the land: under an overcast sky greens look deeper, not grey.
       Overcast: darker and a touch richer (no glare, no haze), so it reads as shade under clouds, not as mist. Rain: darker still and slightly cooler, the colour stays */
    { const L = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11; c = c.map((v) => Math.max(0, L + (v - L) * (1 + 0.12 * oc)) * (1 - 0.2 * oc)); }
    /* clear air: fuller colours, the far ridge a little less (distance still softens it) */
    if (ck > 0) { const L = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11; c = c.map((v) => clamp(L + (v - L) * (1 + 0.14 * ck * (i ? 1 : 0.5)), 0, 255)); }
    const w = Math.min(1, wet * 1.2); c = mix(c, mix(c.map((v) => v * 0.72), hex(HILLS.wet[i]), 0.25), w * 0.75);
    c = mix(c, hex(HILLS.fog[i]), S.fog * 0.9); c = mix(c, hex(HILLS.snow[i]), snowy);
    return mix(c, snowy ? mix(hex(HILLS.night[i]), hex('#5a6478'), 0.5) : hex(HILLS.night[i]), (1 - lit) * 0.92);
  };
  const hills = [0, 1, 2].map((i) => land(season ? season[i] : hex(HILLS.day[i]), i));
  const snowFade = 1 - clamp(Math.max(falling, 1.3 * lying));                      // snow covers the accents
  const crest = [0, 1, 2].map((i) => { const k = season && season.crest && season.crest[i]; return k ? { ...k, col: land(k.col, i), a: k.a * snowFade } : null; });
  const grad = [0, 1, 2].map((i) => { const g = season && season.grad && season.grad[i]; return g ? { cols: g.cols.map((c) => land(c, i)), a: g.a * snowFade, fit: g.fit } : null; });
  const d0 = season && season.drift, drift = d0 && snowFade > 0.5 ? { kind: d0.kind, cols: d0.cols.map((c) => land(c, 2)), a: d0.a } : null;
  let T = pm ? DUSK : DAWN;
  if (doy != null) { const X = pm ? TWI_SEASON.dusk : TWI_SEASON.dawn, q = accentAt(X, doy);
    if (q > 0) T = { band: mix(T.band, X.band, q), upper: mix(T.upper, X.upper, q), top: mix(T.top, X.top, q), k: T.k + (X.k - T.k) * q }; }
  const tw = smooth((7 - e) / 7) * smooth((e + 9) / 6), clear = clamp(1 - oc * 1.4) * (1 - wet) * (1 - (S.fog || 0)) * (S.type ? 0.3 : 1);
  const dim = 0.6 + 0.4 * clamp((e + 6) / 6);                                     // the glow itself fades as night comes
  const twi = { raw: T.band, band: T.band.map((v) => v * dim), upper: T.upper.map((v) => v * dim), top: T.top, a: tw * clear * T.k, pm,
    ca: tw * T.k * (1 - wet) * (1 - (S.fog || 0)) * clamp(1.1 - oc * 1.1) };   // scattered clouds catch the glow best
  return { e, day, oc, sky, hills, crest, grad, drift, twi, shine: (S.shine || 0) * snowFadeK(lying), crisp: ck, golden: Math.max(0, 1 - Math.abs(e - 1.5) / 6) * (1 - oc) };
}

/* ---------------------------------------------------------------- clouds, printed like a woodblock */
/* Each cloud is a density field: soft blobs torn by noise, printed in three flat tones (the shaded side, the body and the
   lit face) with organic edges. By day the light comes from above; around sunset and sunrise from below, in the glow's
   pink or apricot. Hollows in the body (meertjes) give depth and the underside dissolves into the sky (bokashi), as in
   Hasui's skies. A cumulus is printed as overlapping masses: the tower behind, shoulders and body in front.
   The shapes are worked out once per cloud plan, a little per frame so nothing stutters; the colours follow the sky at
   every repaint; each frame only draws the finished prints, drifting with the wind (slower near the horizon). */
const CLD = { PAPER: [250, 246, 236], WARM: [247, 228, 190], SLATE: [96, 108, 130], PINK: [238, 150, 140], VIOLET: [112, 100, 132], DEEP: [70, 60, 90], COOL: [200, 214, 226], GLOW: [253, 232, 196] };
function fbmOf(seed) {
  const hash = (i, j) => { let h = (i * 374761393 + j * 668265263 + seed * 144665) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
  const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1); return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy; };
  return (x, y, o = 4) => { let s = 0, a = 0.5, f = 1; for (let k = 0; k < o; k++) { s += a * vn(x * f, y * f); f *= 2.03; a *= 0.5; } return s / (1 - Math.pow(0.5, o)); };
}
/* the cloud forms (blobs in screen pixels). Each returns one cloud: one or more parts printed over each other */
function cloudForms(R, W, H, ridge, sun) {
  const u = H / 602, part = (type, blobs, o) => ({ type, blobs, o: { ...o, u, H, sun }, seed: Math.floor(R() * 1e6) });
  const one = (p) => ({ parts: [p] });
  /* a thin layer: masses along a band, thickest in the middle (also the high cloud) */
  const strook0 = (x0, x1, cy, h, o = {}) => { const L = x1 - x0, n = Math.max(3, Math.round(L / (h * 2.5))), B = [];
    for (let k = 0; k < n; k++) { const t = (k + 0.5) / n, env = Math.pow(Math.sin(Math.PI * t), 0.6); B.push({ x: x0 + t * L + (R() - 0.5) * h, y: cy + (R() - 0.5) * h * 0.4, rx: L / n * 1.1, ry: h * (0.5 + 0.5 * env) * (0.8 + R() * 0.4), w: 0.6 + 0.6 * env }); }
    return one(part('field', B, { sx: Math.max(40 * u, L / 5), sy: h * 0.35, erode: 0.6, dl: h * 0.35, ...o })); };
  return {
    /* stratocumulus: unequal masses strung together in one band, joined by thinner necks */
    /* a broken band (gap [t0, t1]): no masses in the gap, the shorter piece a little lower and smaller, as a torn-off flard */
    strook(x0, x1, cy, h, o = {}) { const gp = o.gap; if (gp) { o = { ...o }; delete o.gap; }
      const L = x1 - x0, n = Math.max(3, Math.round(L / (h * 3.2))), B = [], lead = Math.floor(n * (0.25 + R() * 0.5)), inGap = (t) => gp && t > gp[0] && t < gp[1], minor = (t) => gp && ((gp[0] + gp[1]) / 2 < 0.5 ? t < gp[0] : t > gp[1]);
      for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; if (inGap(t)) continue; const mk = minor(t) ? 0.82 : 1, env = 0.55 + 0.45 * Math.pow(Math.sin(Math.PI * t), 0.7), sz = (0.45 + R() * 0.8) * env * (k === lead ? 1.4 : 1) * mk, mx = x0 + t * L + (R() - 0.5) * L / n * 0.25, my = cy + (R() - 0.5) * h * 0.35 + (mk < 1 ? h * 0.22 : 0);
        B.push({ x: mx, y: my, rx: L / n * 0.42 * sz, ry: h * 0.62 * sz, w: 1 });
        if (R() < 0.6) B.push({ x: mx + (R() - 0.5) * L / n * 0.3, y: my - h * 0.4 * sz, rx: L / n * 0.22 * sz, ry: h * 0.35 * sz, w: 0.9 });
        if (k < n - 1 && !inGap((k + 1.5) / n)) B.push({ x: mx + L / n * 0.5, y: my + h * 0.22, rx: L / n * 0.34, ry: h * 0.24, w: 0.7 }); }
      return one(part('field', B, { sx: L / n / 3, sy: h / 3, erode: 0.55, dl: h * 0.3, cells: 0.31, ...o })); },
    /* the high cloud (cirrocumulus, altostratus patches): a thin torn layer, partly see-through */
    hoog(x0, x1, cy, h, o = {}) { return strook0(x0, x1, cy, h, { sx: (x1 - x0) / 3, sy: h * 0.18, erode: 0.7, alpha: 0.7, dl: h * 0.3, t3: 0.95, ...o }); },
    /* a cloud street in wind: masses in a row, each joined to the next by a neck, rising a little away from us */
    geregen(x0, x1, cy, h, n = 4, rise = 0.02, o = {}) { const B = [], L = x1 - x0;
      for (let k = 0; k < n; k++) { const t = (k + 0.5) / n, sz = [0.75, 1.15, 0.6, 1, 0.5, 0.9][k % 6], mx = x0 + t * L, my = cy - rise * H * t + h * 0.3 * Math.sin(k * 2.1);
        B.push({ x: mx, y: my, rx: L / n * 0.45 * sz, ry: h * 0.7 * sz, w: 1 }); B.push({ x: mx + L / n * 0.5, y: my + h * 0.25, rx: L / n * 0.35, ry: h * 0.25, w: 0.7 }); }
      return one(part('field', B, { sx: L / n / 3, sy: h / 3, erode: 0.55, dl: h * 0.3, cells: 0.31, ...o })); },
    /* cumulus: the tower behind (cauliflower heads, mostly body tone, its crown lit), shoulders and the broad body in front,
       their lit tops cutting across it; the base lumpy, never cut straight. A small one is at least 0.4 as tall as wide */
    stapel(cx, base, w, h, o = {}) { const fl = !!o.flat; if (fl) { o = { ...o }; delete o.flat; } if (h < 50 * u && !fl) h = Math.max(h, w * 0.4); const small = !fl && h < 50 * u, skew = (R() - 0.5) * 0.35, back = [], front = [];
      const heads = (arr, xx, top, dw, dh, nh) => { nh += 2; for (let q = 0; q < nh; q++) { const a = Math.PI * (0.12 + 0.76 * (q + 0.5 + (R() - 0.5) * 0.4) / nh), r = dw * (0.17 + R() * 0.1) * (0.7 + 0.5 * Math.sin(a));
        const ex = xx - Math.cos(a) * dw * 0.62, ey = top + h * dh * 0.5 * (1 - Math.sin(a)) * 0.9 + r * 0.8;
        arr.push({ x: ex, y: ey, rx: r, ry: r * 0.9, w: 0.95 });
        if (R() < 0.5) arr.push({ x: ex + (R() - 0.5) * r, y: ey - r * 0.75, rx: r * 0.5, ry: r * 0.45, w: 0.9 }); }
        arr.push({ x: xx, y: top + h * dh * 0.3, rx: dw * 0.55, ry: h * dh * 0.25, w: 0.9 }); };
      const mx = cx + skew * w, mw = w * (small ? 0.4 : 0.38);
      back.push({ x: mx, y: base - h * 0.5, rx: mw * 0.75, ry: h * 0.42, w: 0.95 }); heads(back, mx, base - h, mw, 1, small ? 2 : 3 + Math.round(R()));
      const ns = small ? 1 : 2; for (let k = 0; k < ns; k++) { const sd = k ? 1 : -1, dh = 0.55 + R() * 0.22, xx = mx + sd * w * (0.24 + R() * 0.08), dw = w * (0.24 + R() * 0.06);
        front.push({ x: xx, y: base - h * dh * 0.45, rx: dw * 0.75, ry: h * dh * 0.4, w: 0.95 }); heads(front, xx, base - h * dh, dw, dh, 2 + Math.round(R())); }
      const nb = small ? 3 : 5; for (let k = 0; k < nb; k++) { const t = (k + 0.5) / nb; front.push({ x: cx - w / 2 + t * w + (R() - 0.5) * w * 0.05, y: base - h * (0.18 + R() * 0.08), rx: w / nb * 0.85, ry: h * (0.17 + R() * 0.05), w: 0.85 + 0.15 * Math.sin(Math.PI * t) }); }
      const op = { sx: Math.max(w / 8, 22 * u), sy: Math.max(h / 4.5, 9 * u), erode: small ? 0.4 : 0.5, dl: h * 0.14, cells: small ? 0.18 : 0.26, ...o };
      if (small) return one(part('field', back.concat(front), { ...op, base, bh: h * 0.28, p: 3, pk: 1.45 }));
      const cs = Math.max(13 * u, w * 0.06);
      return { parts: [part('field', back, { ...op, sx: cs, sy: cs * 0.85, erode: 0.38, back: true, bok: 0.4, p: 4, cells: -1 }),
        part('field', front, { ...op, base, bh: h * 0.25, p: 3, cells: 0.33, zone: [base - h * 0.62, base - h * 0.12] })] }; },
    /* a bank low on the horizon, behind the far ridge (Hokusai): flattened billows, each lit on its own sunward side */
    bank(xs, hgt, o = {}) { const B = []; for (let px = xs; px < W + 40 * u; px += hgt * (1.3 + R() * 0.7)) { const r = hgt * (0.7 + R() * 0.5); B.push({ x: px, y: ridge(Math.min(W, px)) - hgt * (0.05 + R() * 0.3), rx: r * 1.9, ry: r * 0.7 }); }
      B.sort((p, q) => p.y - q.y);
      return { parts: [part('heap', B, { sx: hgt * 0.5, rough: 0.2, ...o })], still: true }; },
  };
}
/* step 1, once per cloud: the density field (with noise, a lumpy base) */
function* cloudField(P) {
  const o = P.o, u = o.u, B = P.blobs, f = (P.fbm = fbmOf(P.seed));
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  if (P.type === 'heap') {
    for (const b of B) { x0 = Math.min(x0, b.x - b.rx * 1.4); x1 = Math.max(x1, b.x + b.rx * 1.4); y0 = Math.min(y0, b.y - b.ry * 1.4); y1 = Math.max(y1, b.y + b.ry * 1.4); }
    P.x0 = Math.floor(x0); P.y0 = Math.max(0, Math.floor(y0)); P.w = Math.ceil(x1) - P.x0; P.h = Math.min(o.H, Math.ceil(y1)) - P.y0; return;
  }
  const pad = 30 * u;
  for (const b of B) { x0 = Math.min(x0, b.x - b.rx * 1.6); x1 = Math.max(x1, b.x + b.rx * 1.6); y0 = Math.min(y0, b.y - b.ry * 1.8); y1 = Math.max(y1, b.y + b.ry * 1.8); }
  x0 = Math.floor(x0 - pad); y0 = Math.max(0, Math.floor(y0 - pad)); x1 = Math.ceil(x1 + pad); y1 = Math.min(o.H, Math.ceil(y1 + pad));
  const w = x1 - x0, h = y1 - y0; Object.assign(P, { x0, y0, w, h }); if (w < 2 || h < 2) { P.F = null; return; }
  const sx = Math.max(o.sx || 60, 18 * u), sy = Math.max(o.sy || 14, 7 * u), er = o.erode ?? 0.55, p = o.p || 0, pk = o.pk || 1.5, bh = o.bh;
  /* only blobs within reach of a pixel count (beyond 2.6 radii a blob adds less than a thousandth) */
  const bl = B.map((b) => ({ x: b.x, y: b.y, ix: 1 / b.rx, iy: 1 / b.ry, w: b.w || 1, wp: Math.pow(b.w || 1, p || 1), l: b.x - b.rx * 2.6, r: b.x + b.rx * 2.6, t: b.y - b.ry * 2.6, d: b.y + b.ry * 2.6 }));
  const lump = o.base !== undefined ? Float32Array.from({ length: w }, (_, i) => (f((x0 + i) / (bh * 1.6) + 9, 1.3, 3) - 0.5) * bh * 0.9) : null;
  const F = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    const py = y0 + j, row = bl.filter((b) => py >= b.t && py <= b.d);
    for (let i = 0; i < w; i++) {
      const px = x0 + i; let d = 0;
      for (const b of row) { if (px < b.l || px > b.r) continue; const dx = (px - b.x) * b.ix, dy = (py - b.y) * b.iy, q = dx * dx + dy * dy; d += p ? b.wp * Math.exp(-p * q) : b.w * Math.exp(-q); }
      if (p) d = d > 0 ? Math.pow(d, 1 / p) * pk : 0;
      if (d < 0.18) { F[j * w + i] = d * (1 - 0.05 * er); continue; }      // too thin to ever show: the noise can't lift it into view
      d *= 1 - er + er * 1.9 * f(px / sx, py / sy, 5);
      if (lump) { const lo = o.base - bh * 0.25 + lump[i]; if (py > lo) d *= 1 - sm(lo, o.base + bh * 0.35 + lump[i], py) * (0.5 + 0.5 * sm(0.4, 0.62, f(px / (bh * 0.7) + 2, py / (bh * 0.3), 3))); }
      F[j * w + i] = d;
    }
    if ((j & 15) === 15) yield;
  }
  P.F = F;
}
/* step 2, once per light: which tone each pixel takes (shade, body, lit) and how solid it is. eve: lit from below */
function* cloudLight(P, eve) {
  const key = eve ? 'e' : 'a'; if (P[key] !== undefined) return;
  const { o, x0, y0, w, h } = P, f = P.fbm, AL = new Uint8Array(w * h), KB = new Uint8Array(w * h), KL = new Uint8Array(w * h);
  if (P.type === 'heap') {
    const B = P.blobs, sun = o.sun; let cx = 0, cy = 0; B.forEach((b) => { cx += b.x; cy += b.y; }); cx /= B.length; cy /= B.length;
    let lx, ly;
    if (eve) { lx = 0.3 * (Math.sign(sun[0] - cx) || 1); ly = -1; } else { lx = sun[0] - cx; ly = sun[1] - cy; const n = Math.hypot(lx, ly) || 1; lx = (lx / n) * 0.5; ly = (ly / n) * 0.5 - 0.5; }
    const l2 = Math.hypot(lx, ly); lx /= l2; ly /= l2;
    const sx = o.sx || 30, rough = o.rough ?? 0.22, bias = eve ? 0.15 : 0, a0 = o.alpha ?? 1;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const px = x0 + i + 0.5, py = y0 + j + 0.5, n = f(px / sx, py / sx, 4), rr = 1 + rough * (n - 0.5) * 2.2; let own = -1, mg = -1;
        for (let k = 0; k < B.length; k++) { const b = B[k], dx = (px - b.x) / b.rx, dy = (py - b.y) / b.ry, m = rr - Math.sqrt(dx * dx + dy * dy); if (m > 0) own = k; if (m > mg) mg = m; }
        if (mg < -0.04) continue;
        let kb = 1, kl = 0;
        if (own >= 0) { const b = B[own], uu = ((px - b.x) / b.rx) * lx + ((py - b.y) / b.ry) * ly, n2 = f(px / (sx * 0.5) + 9.7, py / (sx * 0.5) + 1.3, 3) - 0.5;
          kl = sm(0.08, 0.16, uu + n2 * 0.5 + bias); kb = sm(-0.42, -0.32, uu + n2 * 0.4); }
        const k = j * w + i; AL[k] = sm(-0.04, 0.04, mg) * a0 * 255 + 0.5; KB[k] = kb * 255 + 0.5; KL[k] = kl * 255 + 0.5;
      }
      if ((j & 15) === 15) yield;
    }
    P[key] = { al: AL, kb: KB, kl: KL }; return;
  }
  const F = P.F; if (!F) { P[key] = null; return; }
  const T1 = 0.42, T2 = o.t2 || 0.62, T3 = o.t3 || 0.8, CEL = o.cells ?? 0.33, dl = Math.round(o.dl || 7), a0 = o.alpha ?? 1, bok = o.bok ?? 1, zone = o.zone;
  const sx = Math.max(o.sx || 60, 18 * o.u), sy = Math.max(o.sy || 14, 7 * o.u), at = (i, j) => (j < 0 || j >= h || i < 0 || i >= w ? 0 : F[j * w + i]);
  /* by day the light comes from where the sun stands: mostly from above, leaning towards the sun's side (and from below for a
     cloud higher than a low sun). At dusk it comes from below, from the glow on the horizon */
  let lx = 0, ly = eve ? 1 : -1;
  if (!eve && o.sun) { const dx = o.sun[0] - (x0 + w / 2), dy = o.sun[1] - (y0 + h / 2), n = Math.hypot(dx, dy) || 1;
    lx = 0.75 * dx / n; ly = -0.55 + 0.75 * dy / n; const m = Math.hypot(lx, ly) || 1; lx /= m; ly /= m; }
  const ox = Math.round(lx * dl), oy = Math.round(ly * dl);
  for (let j = 0; j < h; j++) {
    const py = y0 + j, zy = zone ? sm(zone[0], zone[0] + (zone[1] - zone[0]) * 0.35, py) * sm(zone[1], zone[1] - (zone[1] - zone[0]) * 0.25, py) : 1;
    for (let i = 0; i < w; i++) {
      const k = j * w + i, fv = F[k]; if (fv < T1 - 0.03) continue;
      /* the density on the side away from the light: mass behind means this surface faces the light */
      const toward = at(i - ox, j - oy), away = at(i + ox, j + oy), px = x0 + i;
      let kb = sm(T1, T1 + 0.08, toward), kl = sm(T3 - 0.05, T3 + 0.05, toward) * sm(0, 0.06, fv - away * 0.97);
      if (toward > T3 - 0.05 && CEL >= 0) {
        /* meertjes: hollows between the billows, in the middle band of the body, stretched sideways, the deepest with a darker core */
        const cells = zone ? f(px / (sx * 0.32) + 7.1, py / (sy * 0.75) + 3.3, 3) : f(px / (sx * 0.45) + 7.1, py / (sy * 1.1) + 3.3, 3);
        const zn = zone ? zy * sm(T3, T3 + 0.35, toward) : 1, cel = zone ? CEL * zn : CEL, cv = cells + (toward - T3) * 0.5;
        kl *= sm(cel - 0.04, cel + 0.04, cv);
        if (zone) kb *= 1 - 0.8 * sm(cel - 0.09, cel - 0.13, cv) * sm(0.2, 0.5, zn);
      }
      if (o.back) kl *= 0.55 + 0.45 * sm(T3 + 0.08, T3 + 0.25, toward);      // a mass further back: mostly body tone, only its crown lit
      let al = sm(T1 - 0.045, T1 + 0.045, fv); al *= 1 - 0.55 * (1 - sm(T1 * 0.6, T2, toward)) * bok;   // the underside dissolves (bokashi)
      AL[k] = al * a0 * 255 + 0.5; KB[k] = kb * 255 + 0.5; KL[k] = kl * 255 + 0.5;
    }
    if ((j & 31) === 31) yield;
  }
  P[key] = { al: AL, kb: KB, kl: KL };
}
/* step 3, at every repaint: the colours, from the sky behind each row and the light of the moment. C.tones(y, heap) gives
   [shade, body, lit] for light from above (a) and from below (e); C.ev = how much the low glow lights it from below */
function* cloudColour(cl, C) {
  const ev = C.ev, needA = ev < 0.995, needE = ev > 0.005;
  for (const P of cl.parts) { if (P.w === undefined) yield* cloudField(P); if (needA) yield* cloudLight(P, false); if (needE) yield* cloudLight(P, true); }
  const x0 = Math.min(...cl.parts.map((P) => P.x0)), y0 = Math.min(...cl.parts.map((P) => P.y0));
  const w = Math.max(...cl.parts.map((P) => P.x0 + P.w)) - x0, h = Math.max(...cl.parts.map((P) => P.y0 + P.h)) - y0;
  if (w < 2 || h < 2) return null;
  const D = new Uint8ClampedArray(w * h * 4), wa = 1 - ev;
  for (const P of cl.parts) {
    const A = needA ? P.a : null, E = needE ? P.e : null; if ((needA && !A) || (needE && !E)) continue;
    const ox = P.x0 - x0, oy = P.y0 - y0, heap = P.type === 'heap';
    /* a cloud in front of the sun is lit from behind: its face towards us is in its own shade, only the rim catches the light */
    let bl = 0; if (C.sun && !heap) { const sn = C.sun, wx = (cl.off || 0) + P.x0 + P.w / 2, dx = (sn.x - wx) / (P.w * 0.5 + sn.r), dy = (sn.y - (P.y0 + P.h / 2)) / (P.h * 0.5 + sn.r);
      bl = clamp(1.25 - Math.hypot(dx, dy)) * C.direct; }
    const fl = 1 - 0.8 * bl, fb = 1 - 0.3 * bl;
    for (let j = 0; j < P.h; j++) {
      const t = C.tones(P.y0 + j, heap), ta = t.a, te = t.e;
      for (let i = 0; i < P.w; i++) {
        const k = j * P.w + i, aa = A ? (A.al[k] / 255) * wa : 0, ae = E ? (E.al[k] / 255) * ev : 0, a = aa + ae; if (a < 0.004) continue;
        let r = 0, g = 0, b = 0;
        if (aa > 0) { const kb = (A.kb[k] / 255) * fb, kl = (A.kl[k] / 255) * fl, s = ta[0], m = ta[1], l = ta[2];
          let v = s[0] + (m[0] - s[0]) * kb; r = (v + (l[0] - v) * kl) * aa; v = s[1] + (m[1] - s[1]) * kb; g = (v + (l[1] - v) * kl) * aa; v = s[2] + (m[2] - s[2]) * kb; b = (v + (l[2] - v) * kl) * aa; }
        if (ae > 0) { const kb = E.kb[k] / 255, kl = E.kl[k] / 255, s = te[0], m = te[1], l = te[2];
          let v = s[0] + (m[0] - s[0]) * kb; r += (v + (l[0] - v) * kl) * ae; v = s[1] + (m[1] - s[1]) * kb; g += (v + (l[1] - v) * kl) * ae; v = s[2] + (m[2] - s[2]) * kb; b += (v + (l[2] - v) * kl) * ae; }
        const ac = Math.min(1, a), q = ((oy + j) * w + ox + i) * 4, da = D[q + 3] / 255, keep = da * (1 - ac), oa = ac + keep;   // printed over the part behind
        D[q] = (r * (ac / a) + D[q] * keep) / oa; D[q + 1] = (g * (ac / a) + D[q + 1] * keep) / oa; D[q + 2] = (b * (ac / a) + D[q + 2] * keep) / oa; D[q + 3] = oa * 255;
      }
      if ((j & 31) === 31) yield;
    }
  }
  const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(D, w, h), 0, 0);
  return { c, x0, y0, w, h };
}

/* ---------------------------------------------------------------- the element */
const DAYS = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const CODE_COLOR = { geel: '#e8c25a', oranje: '#e08a3c', rood: '#d4553d' };
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@600&family=Inter:wght@400;500;600&display=swap';
const STYLE = `
  :host { display:block; position:relative; width:100%; height:100%; min-height:100vh; overflow:hidden; background:#14161b; contain:strict; }
  .scene { position:absolute; inset:0; opacity:0; transition:opacity .7s ease; }
  .scene.ready { opacity:1; }
  canvas { position:absolute; inset:0; width:100%; height:100%; display:block; }
  .txt { position:absolute; left:6.2%; top:7.5%; color:#f3e6cc; pointer-events:none; }
  .scene.settled .txt { transition:color 4s, transform 2s; }
  .txt.ink { color:#23272f; }
  .clock { font:600 min(23vw,30vh)/.9 'Shippori Mincho','Noto Serif JP',Georgia,serif; letter-spacing:-.02em; text-shadow:0 2px 26px rgba(0,0,0,.25); }
  .temp { font:600 min(8.6vw,13.5vh)/.9 'Shippori Mincho','Noto Serif JP',Georgia,serif; letter-spacing:-.02em; text-shadow:0 2px 20px rgba(0,0,0,.2); }
  .txt.ink .clock { text-shadow:0 0 18px rgba(255,250,240,.22); }
  .txt.ink .temp { text-shadow:none; }
  .date { font:500 min(3.2vw,5vh)/1.2 Inter,system-ui,sans-serif; margin-top:2.6vh; opacity:.92; }
  .wx { display:flex; align-items:flex-start; gap:2.2vh; margin-top:3vh; }
  .wx[hidden] { display:none; }
  .cond { font:500 min(3.2vw,5vh)/1.15 Inter,system-ui,sans-serif; }
  .note { font:400 min(2.5vw,3.9vh)/1.3 Inter,system-ui,sans-serif; opacity:.8; margin-top:.4vh; display:flex; align-items:center; gap:.5em; }
  .rule { width:1px; align-self:stretch; background:currentColor; opacity:.3; margin:.6vh 0; }
  .wx.set .rule { align-self:flex-start; }
  .code { font:600 min(2.1vw,3.3vh)/1 Inter,system-ui,sans-serif; padding:.35em .6em; border-radius:99px; color:#23272f; }
  .code[hidden] { display:none; }
  .debug { position:absolute; right:8px; bottom:8px; max-width:46%; font:11px/1.35 ui-monospace,monospace; color:#f3e6cc; background:rgba(15,17,22,.72); padding:8px 10px; border-radius:8px; white-space:pre-wrap; }
  .debug[hidden] { display:none; }
`;

/* wind strokes are drawn by steering, the way a brush or a Ghibli/Breath of the Wild wind trail moves: a heading that sways
   gently (the wave) and, for a loop, one or two whole turns whose curvature swells and fades smoothly. So every bend is round,
   the line leaves the loop in the direction it came in, and the eye of the loop stays open. Three loops, each a little different every time. */
const bump = (t, c, wd) => Math.exp(-(((t - c) / wd) ** 2));
const LOOPS = [
  { size: 2.5, turns: 1, w: (t) => 0.12 + bump(t, 0.55, 0.24) },                                 // a round loop the line rises into
  { size: 2.6, turns: 1, w: (t) => 0.15 + bump(t, 0.3, 0.13) + 0.8 * bump(t, 0.72, 0.13) },       // a long, oval loop that leans with the wind
  { size: 2.1, turns: 2, w: (t) => 0.04 + bump(t, 0.27, 0.12) + 1.33 * bump(t, 0.75, 0.09) },  // two loops a little apart, the second smaller
];
function windPath(len, loopAt, kind, R, A, kw, ph) {
  const step = 2, lp = LOOPS[kind], L = lp ? 2 * Math.PI * R * lp.size * lp.turns * (0.85 + Math.random() * 0.3) : 0, total = len + L;
  const n = Math.ceil(L / step), wt = [];
  let sum = 0; for (let i = 0; i < n; i++) { const v = lp.w((i + 0.5) / n); wt.push(v); sum += v; }
  const xs = [0], ys = [0]; let x = 0, y = 0, turned = 0, j = 0;
  for (let s = 0; s < total; s += step) {
    const inLoop = lp && s >= loopAt && j < n, sw = s < loopAt || !lp ? s : inLoop ? loopAt : s - L;
    if (inLoop) turned += (lp.turns * 2 * Math.PI * wt[j++]) / sum;
    const h = Math.atan(A * kw * Math.cos(sw * kw + ph)) - turned;   // turning negative = up and over (screen y points down)
    x += Math.cos(h) * step; y += Math.sin(h) * step; xs.push(x); ys.push(y);
  }
  return { xs, ys, step, total };
}

class EchoScreensaver extends HTMLElement {
  constructor() {
    super();
    const r = this.attachShadow({ mode: 'open' });
    r.innerHTML = `<style>${STYLE}</style><div class="scene"><canvas></canvas>
      <div class="txt"><div class="clock"></div><div class="date"></div>
        <div class="wx" hidden><div class="temp"></div><div class="rule"></div><div><div class="cond"></div><div class="note"><span class="code" hidden></span><span class="nt"></span></div></div></div></div>
      </div><div class="debug" hidden></div>`;
    this.$ = (s) => r.querySelector(s);
    this.C = this.$('canvas'); this.X = this.C.getContext('2d');
    this.cfg = {}; this.states = {}; this.ids = null; this.geo = null;
    this.D = null; this.S = interpret(readWeather({}, {}, Date.now()), 10, Date.now()); this.hasData = false;
    this.bands = []; this.drops = []; this.flakes = []; this.stars = []; this.clouds = []; this.cloudsOld = []; this._jobs = {};
    this.gust = { t: 9, next: 2, k: 1 }; this.flash = 0; this.nextBolt = 3;
  }

  /* the scene stays dark until the weather is known (from Home Assistant, or the last known weather), then fades in */
  _ready() { if (this.isReady) return; this.isReady = true; clearTimeout(this._readyTimer); this.$('.scene').classList.add('ready'); setTimeout(() => this.$('.scene').classList.add('settled'), 1500); }
  useCache(c) {
    if (!c || !c.D) return false;
    this.ids = c.ids || this.ids; if (c.geo) this.geo = c.geo;
    this.D = c.D; this.hasData = true; this.S = interpret(this.D, this._sun(this._now()).alt, this._now()); this._sig = JSON.stringify(this.S);
    if (c.swe != null) { this.swe = c.swe; this._snowT = c.snowT; }
    this._rebuild(); this._ready(); return true;
  }

  connectedCallback() {
    if (!document.querySelector('link[data-echo-ss-font]')) {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = FONT_URL; l.dataset.echoSsFont = ''; document.head.appendChild(l);
    }
    this._ro = new ResizeObserver(() => this._size()); this._ro.observe(this);
    this._minute = setInterval(() => this._tick(), 5000);
    this._size(); this._tick(true);
    this._readyTimer = setTimeout(() => this._ready(), this.cfg.wait || 6000);   // no weather after a while: show what we have
    this._raf = requestAnimationFrame((t) => this._frame(t));
  }
  disconnectedCallback() { this._ro && this._ro.disconnect(); clearInterval(this._minute); cancelAnimationFrame(this._raf); this._raf = null; }

  /* data in: a states map shaped like hass.states, plus the location */
  setStates(states, geo) {
    this.states = states; if (geo) this.geo = geo;
    if (!this.ids) this.ids = discover(states, this.cfg);
    this._weatherChanged();
  }
  _weatherChanged() {
    const now = this._now();
    if (this.isDemo || !this.ids) { if (this.D) { this.S = interpret(this.D, this._sun(now).alt, now); this._sig = JSON.stringify(this.S); this._rebuild(); } return; }
    this.D = readWeather(this.states, this.ids, now);
    this.hasData = this.D.temp !== null || this.D.cloud !== null;
    const S = interpret(this.D, this._sun(now).alt, now);
    const sig = JSON.stringify(S);
    if (sig !== this._sig) { this._sig = sig; this.S = S; this._rebuild(); } else this._text();
    if (this.hasData) {
      this._ready();
      if (this.standalone && now - (this._saved || 0) > 60000) { this._saved = now; saveCache({ ids: this.ids, geo: this.geo, D: this.D, swe: this.swe, snowT: this._snowT }); }
    }
  }
  setDemo(D, hour) { this.isDemo = true; this.demoHour = hour; setTimeout(() => this._ready()); this.D = Object.assign(readWeather({}, {}, Date.now()), D); this.hasData = true; this.S = interpret(this.D, this._sun(this._now()).alt, this._now()); this._sig = ''; this._rebuild(); }

  _now() { if (this.demoHour == null) return Date.now(); const d = this.cfg.datum ? new Date(`${new Date().getFullYear()}-${this.cfg.datum}T00:00`) : new Date(); d.setHours(0, 0, 0, 0); return +d + this.demoHour * 3600000; }
  _loc() { return this.geo || { lat: 52.1, lon: 5.1 }; }
  _lying() { return this.cfg.sneeuwdek != null ? clamp(+this.cfg.sneeuwdek) : this.isDemo ? clamp(this.D && this.D.lying || 0) : cover(this.swe); }
  /* keep the snowpack up to date while the page runs: called every 2 minutes with the real weather */
  _snowLive(now) {
    if (this.isDemo || !this.D) return;
    const last = this._snowT || now; this._snowT = now; const h = Math.min(1, (now - last) / 36e5); if (!h) return;
    const D = this.D, mmh = this.S && this.S.type === 'snow' ? D.rain : null;
    const before = cover(this.swe);
    this.swe = snowHour(this.swe || 0, this.S && this.S.type === 'snow' ? 'snowy' : D.cond, D.temp, mmh, h);
    if (Math.abs(cover(this.swe) - before) > 0.02) this._rebuild();
  }
  /* rebuild the snowpack from Home Assistant's history (callWS: a function that sends one websocket command) */
  async seedSnow(callWS) {
    if (!this.ids || !this.ids.weather) return;
    const now = Date.now();
    try {
      const h = await callWS({ type: 'history/history_during_period', start_time: new Date(now - 72 * 36e5).toISOString(), end_time: new Date(now).toISOString(),
        entity_ids: [this.ids.weather, this.ids.temp].filter(Boolean), minimal_response: true, no_attributes: true, significant_changes_only: false });
      const swe = snowFromHistory(h || {}, this.ids, now);
      if (swe != null) { this.swe = swe; this._snowT = now; this._rebuild(); }
    } catch (e) { /* no history: the live pack keeps going */ }
  }
  _sun(ms) { const { lat, lon } = this._loc(); return sunAt(ms, lat, lon); }

  /* every 5 s: the clock; every 2 minutes (and on a new day): sun, moon and the painted layers */
  _tick(force) {
    const now = this._now(), d = new Date(now), m = Math.floor(now / 60000);
    if (m !== this._lastMin || force) { this._lastMin = m; this._text(); }
    const slot = Math.floor(now / 120000);
    if (slot !== this._slot || force) { this._slot = slot; if (this.D && !force) { this._snowLive(now); this._weatherChanged(); this._rebuild(); } }
    if (!this._sd || this._sd.day !== new Date(d).setHours(0, 0, 0, 0)) { const { lat, lon } = this._loc(); this._sd = sunDay(now, lat, lon); }
    /* the text block wanders a few pixels every 10 minutes, so nothing stands still for hours */
    const k = Math.floor(now / 600000), R = rng(k % 997 + 1); this.$('.txt').style.transform = `translate(${(R() - .5) * 8}px,${(R() - .5) * 6}px)`;
  }

  _size() {
    const r = this.getBoundingClientRect(); if (!r.width || !r.height) return;
    this.DPR = Math.min(window.devicePixelRatio || 1, 2); this.W = r.width; this.H = r.height;
    this.C.width = this.W * this.DPR; this.C.height = this.H * this.DPR; this.X.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    this.moonC = null; this._rebuild();
  }

  _rebuild() {
    if (!this.W) return;
    const now = this._now(), sun = this._sun(now);
    const sd = this.cfg.datum ? +new Date(`${new Date().getFullYear()}-${this.cfg.datum}T12:00`) : now, la = this._loc().lat;
    this._doy = dayOfYear(sd, la); this._vGen = (this._vGen || 0) + 1;
    this.V = palette(this.S, sun.alt, seasonHills(sd, la), this._lying(), seasonSky(sd, la), sun.az > 180, this._doy); this._sunNow = sun;
    const { lat, lon } = this._loc(); this._moonNow = moonAt(now, lat, lon);
    if (!this._sd || this._sd.day !== new Date(now).setHours(0, 0, 0, 0)) this._sd = sunDay(now, lat, lon);
    this._plan = this._cloudPlan();
    this._paintBG(); this._makeBands(); this._cloudsUpdate(); this.drops = []; this.flakes = []; this._text();
  }

  /* ------------------------------------------------ static layers */
  _grain() {
    if (this._g) return this._g;
    const g = document.createElement('canvas'); g.width = g.height = 180; const x = g.getContext('2d'), im = x.createImageData(180, 180), R = rng(42);
    for (let i = 0; i < im.data.length; i += 4) { const v = 110 + R() * 145; im.data[i] = v; im.data[i + 1] = v * 0.97; im.data[i + 2] = v * 0.9; im.data[i + 3] = 20; }
    x.putImageData(im, 0, 0); return (this._g = g);
  }
  _ridgeY(i, x) {
    const { W, H } = this, u = x / W, base = [0.665, 0.745, 0.835][i] * H, amp = [0.05, 0.042, 0.032][i] * H, p = [0.3, 2.1, 4.4][i], tilt = [0.09, 0.07, 0.05][i] * H;
    return base + tilt * (0.5 - u) - amp * (0.55 * Math.sin(u * Math.PI * [1.6, 2.2, 1.3][i] + p) + 0.3 * Math.sin(u * Math.PI * [3.7, 4.9, 3.1][i] + p * 2) + 0.15 * Math.sin(u * Math.PI * 9 + p * 3));
  }
  /* the x positions a crest is drawn through: every 8 px and always one just past the right edge, so the land runs to the end of the frame */
  _xs() { const W = this.W; if (this.__xs && this.__xs.W === W) return this.__xs; const a = []; for (let x = 0; x < W; x += 8) a.push(x); a.push(W + 1); a.W = W; return (this.__xs = a); }
  _layer() { const c = document.createElement('canvas'); c.width = this.W * this.DPR; c.height = this.H * this.DPR; const x = c.getContext('2d'); x.setTransform(this.DPR, 0, 0, this.DPR, 0, 0); return [c, x]; }
  _paintBG() {
    const { W, H, V, S } = this, grain = this._grain();
    const [c, s] = this._layer();
    /* the sky is one smooth wash, like a printer's bokashi melting from one ink into the next: a few key colours from the top
       edge down to the horizon, joined by one smooth curve in OKLab, so no colour stops or starts at a visible edge */
    const tw = V.twi, on = tw && tw.a > 0.02;
    const bk = [[0, mix(V.sky[0], INK, 0.15)], [0.12, V.sky[0]], [0.5, V.sky[1]], [0.8, V.sky[2]]], base = washOf(bk);
    let at = base;
    if (on) {
      /* twilight as in the prints: the blue held to the top edge, a wide muted middle (about a third of the sky) and the glow
         on the horizon. At dawn the middle becomes a strip of paper between the blue and the gold, but only once the type is
         dark, because light type on a light strip would be hard to read */
      const pk = !tw.pm ? smooth((lum(V.sky[1]) - 0.46) / 0.16) : 0, pap = mix(PAPER, tw.upper, 0.15);
      const mid = mix(tw.upper, pap, pk), wm = tw.a * 0.55 * (1 - pk) + Math.min(1, tw.a * 1.5) * 0.8 * pk;
      const T = [[0, tw.top, tw.a * 0.6], [0.14, mix(tw.top, mid, 0.45), (tw.a * 0.6 + wm) / 2], [0.3, mid, wm],
        [0.46, mix(mid, tw.band, 0.5), (wm + tw.a) / 2], [0.62, tw.band, tw.a], [0.8, tw.band, tw.a]];
      at = washOf(T.map(([f, c, w]) => [f, mix(base(f), c, w)]));
    }
    const g = s.createLinearGradient(0, 0, 0, H * 0.8);
    for (let k = 0; k <= 40; k++) g.addColorStop(k / 40, css(at((k / 40) * 0.8)));
    s.fillStyle = g; s.fillRect(0, 0, W, H); this._skyAt = at;
    if (!this._useScr()) this._paintDeck(s);   // with the screens the pack is a screen of its own
    s.globalCompositeOperation = 'soft-light'; s.fillStyle = s.createPattern(grain, 'repeat'); s.fillRect(0, 0, W, H); s.globalCompositeOperation = 'source-over';
    const ridges = [0, 1, 2].map((i) => {
      const [rc, r] = this._layer();
      let top = H; for (let k = 0; k < 40; k++) top = Math.min(top, this._ridgeY(i, (k / 39) * W));
      r.beginPath(); r.moveTo(0, H); for (const x of this._xs()) r.lineTo(x, this._ridgeY(i, x)); r.lineTo(W + 1, H); r.closePath();
      const rg = r.createLinearGradient(0, top, 0, top + H * 0.17);           // bokashi: deeper at the crest
      const ck = V.crest && V.crest[i], top0 = mix(V.hills[i], INK, 0.16 * (1 - (ck ? Math.min(1, ck.a) : 0)));
      rg.addColorStop(0, css(ck ? mix(top0, ck.col, Math.min(1, ck.a)) : top0));
      if (ck && ck.band) rg.addColorStop(0.45, css(mix(V.hills[i], ck.col, Math.min(1, ck.a) * 0.55))); rg.addColorStop(1, css(mix(V.hills[i], V.sky[2], 0.2 * (1 - 0.7 * V.oc) * (1 - 0.5 * V.crisp))));   // overcast: no haze, so less sky in the land
      const gd = V.grad && V.grad[i];
      if (gd && gd.a > 0.01) {          // the accent's own bokashi, from the crest down to the foot, following the crest line (painted in narrow strips)
        const k = Math.min(1, gd.a), c0 = css(mix(mix(V.hills[i], INK, 0.06), gd.cols[0], k)), c1 = css(mix(V.hills[i], gd.cols[1], k * 0.85)), c2 = css(mix(V.hills[i], gd.cols[2], k * 0.8));
        r.save(); r.clip();
        for (let x = 0; x < W; x += 4) {
          const y0 = Math.min(this._ridgeY(i, x), this._ridgeY(i, x + 4)) - 1;
          /* fit: the whole bokashi lies in the part you see, from the crest down to where the ridge in front covers it */
          const y1 = gd.fit && i < 2 ? Math.max(y0 + 26, Math.min(this._ridgeY(i + 1, x), this._ridgeY(i + 1, x + 4)) + 4) : y0 + (H - y0) * 0.7;
          const g2 = r.createLinearGradient(0, y0, 0, y1);
          g2.addColorStop(0, c0); g2.addColorStop(gd.fit ? 0.45 : 0.4, c1); g2.addColorStop(1, c2); r.fillStyle = g2; r.fillRect(x - 0.5, y0, 5, H - y0);
        }
        r.restore();
      } else { r.fillStyle = rg; r.fill(); }
      const ly = this._lying();
      if (ly > 0.03 && ly < 0.95) {                                             // a thin layer: a white cap along each crest, fading downwards
        r.globalCompositeOperation = 'source-atop'; const u = H / 602, a = clamp(ly * 3) * (1 - 0.25 * i);
        /* like the snow on a Hiroshige peak: a crisp white cap whose lower edge wanders a little */
        const d = (x) => (5 + 13 * (0.5 + 0.5 * Math.sin(x * 0.009 + i * 2.1) * Math.sin(x * 0.0041 + i))) * u * (0.6 + ly);
        r.fillStyle = css([248, 249, 251], a * 0.85); r.beginPath();
        for (const x of this._xs()) { const y = this._ridgeY(i, x) - 2; x ? r.lineTo(x, y) : r.moveTo(x, y); }
        for (const x of this._xs().slice().reverse()) r.lineTo(x, this._ridgeY(i, x) + d(x));
        r.closePath(); r.fill(); r.globalCompositeOperation = 'source-over';
      } else if ((S.frost || S.glaze) && ly <= 0.03) {                          // rijp: a pale line of rime along the crest; ijzel: a firmer, glassier rim of ice
        r.strokeStyle = S.glaze ? css([236, 244, 250], 0.62 - i * 0.12) : css(mix(PAPER, [255, 255, 255], 0.6), 0.55 - i * 0.1); r.lineWidth = S.glaze ? 2 : 1.6; r.beginPath();
        for (const x of this._xs()) { const y = this._ridgeY(i, x) + 1; x ? r.lineTo(x, y) : r.moveTo(x, y); } r.stroke();
      }
      if (V.shine > 0.05) {
        /* sunlight across the land: towards the sun the slopes grow warmer and fuller (a broad soft-light wash of gold, centred
           under the real sun), away from it they keep their own colour. One wide, smooth wash, no patches: the silhouettes
           have no relief of their own, so the light is told across the whole width, the way a printer wipes a warm tone in */
        const sx = this._sunX(), top = this._ridgeY(i, sx), k = V.shine * [0.5, 0.75, 0.6][i];
        const g = r.createRadialGradient(sx, top - H * 0.05, 0, sx, top - H * 0.05, W * 0.62);
        g.addColorStop(0, css(SUNLIGHT, k)); g.addColorStop(0.55, css(SUNLIGHT, k * 0.45)); g.addColorStop(1, css(SUNLIGHT, 0));
        r.save(); r.globalCompositeOperation = 'soft-light'; r.fillStyle = g;
        r.beginPath(); r.moveTo(0, H); for (const x of this._xs()) r.lineTo(x, this._ridgeY(i, x) + 0.5); r.lineTo(W + 1, H); r.closePath(); r.fill();
        r.restore();
      }
      {
        /* the key block's line along the crest, as in Hiroshige: the crest's own colour, deeper, cut by hand, so a little thicker
           where the crest swells and thinner on the slopes; on the far ridge it fades into the haze */
        const cc = ck ? mix(top0, ck.col, Math.min(1, ck.a)) : top0, rcol = mix(mix(cc, INK, 0.42), V.sky[2], [0.2, 0.06, 0][i]), xs = this._xs(), wd = [1.4, 1.9, 2.4][i];
        r.save(); r.globalCompositeOperation = 'source-atop'; r.fillStyle = css(rcol, 0.9); r.beginPath();
        xs.forEach((x, k) => { const y = this._ridgeY(i, x) - 1; k ? r.lineTo(x, y) : r.moveTo(x, y); });
        for (let k = xs.length - 1; k >= 0; k--) { const x = xs[k], sl = Math.abs(this._ridgeY(i, x + 4) - this._ridgeY(i, x - 4)) / 8;
          r.lineTo(x, this._ridgeY(i, x) + wd * (0.75 + 0.35 * Math.sin(x * 0.021 + i * 1.7) + 0.2 * Math.sin(x * 0.067 + i)) * (1 - 0.35 * Math.min(1, sl * 3))); }
        r.closePath(); r.fill(); r.restore();
      }
      r.globalCompositeOperation = 'source-atop'; r.fillStyle = r.createPattern(grain, 'repeat'); r.fillRect(0, 0, W, H);
      return rc;
    });
    /* light or dark type: whichever reads best on the sky actually painted behind the small text (date and weather row);
       the large clock reads well either way */
    const rl = (c) => 0.2126 * toLin(c[0]) + 0.7152 * toLin(c[1]) + 0.0722 * toLin(c[2]), lp = rl(PAPER) + 0.05, li = rl(hex('#23272f')) + 0.05;
    let cPaper = 99, cInk = 99; for (let f = 0.16; f <= 0.34; f += 0.03) { const l = rl(at(f)) + 0.05; cPaper = Math.min(cPaper, lp / l); cInk = Math.min(cInk, l / li); }
    const ink = cInk > cPaper, busy = S.cloud > 0.2 || S.fog || S.type;
    const v = this.X.createRadialGradient(W * 0.2, H * 0.3, 0, W * 0.2, H * 0.3, W * 0.48);
    v.addColorStop(0, ink ? `rgba(250,244,230,${busy ? 0.2 : 0})` : `rgba(10,12,16,${busy ? 0.28 : 0.14})`); v.addColorStop(1, 'rgba(0,0,0,0)');
    if (this.BG && !this._noFade) { this._BG0 = this.BG; this._fadeT = performance.now(); } else this._BG0 = null;
    this.BG = { c, ridges, wash: v };
    this.$('.txt').classList.toggle('ink', ink);
  }

  /* ------------------------------------------------ sun, moon, stars */
  _sunX() { const sd = this._sd || {}, now = this._now(), t = sd.rise && sd.set ? (now - sd.rise) / (sd.set - sd.rise) : 0.5; return this.W * (0.6 + 0.35 * clamp(t, -0.05, 1.05)); }
  _drawSun() {
    const { X, W, H, V, S } = this, e = this._sunNow.alt, sd = this._sd;
    this._veil = 0; this._sunDraw = null; if (e < -3) return;
    if (this._useScr() && (S.cloud ?? 0) >= 0.8 && S.sunlit < 0.42) return;   // under the shut pack there is no sun to see, not even a pale disc
    const vis = S.sunlit * (1 - S.fog * 0.5), x = this._sunX(), y = H * 0.64 - (e / Math.max(10, sd.max)) * H * 0.44, r = Math.min(W, H) * (0.075 + 0.015 * V.golden);
    /* behind a veil, a thin deck or a passing cloud the sun is a soft bright patch rather than a sharp disc */
    const P = this._plan || {}, soft = Math.max(P.soft || 0, S.cloud > 0.1 && !P.oc ? 0.45 * (1 - S.sunlit) : 0) * clamp((e + 1) / 4);
    if (soft > 0.02) { glow(X, x, y, r * 0.5, r * 5.5, [255, 244, 226], Math.min(0.6, soft * 1.25)); glow(X, x, y, r, r * 9, [255, 236, 206], soft * 0.4); }
    /* through a veil or haze the sun still reads: a paler disc in a wide bright aureole, as the light scatters in the cloud */
    this._veil = soft > 0.02 && !S.type ? soft : 0;
    const da = Math.max(vis, Math.min(0.75, soft * 1.8));
    if (da < 0.05) return;
    if (V.golden > 0.05) glow(X, x, y, r, r * 5, hex('#e58a4c'), 0.22 * V.golden * vis);
    /* colour by height in today's arc: deep hiwada at rise and set, vermilion in between, a light apricot at the top of the day.
       The higher the sun climbs in its season (15 degrees at a winter noon, 62 at midsummer), the shorter its path through the
       air: in summer the upper part of the arc is a touch lighter, a hint of that, never a white sun */
    const h = clamp(e / Math.max(10, sd.max)), ss = clamp(((sd.max || 15) - 15) / 47);
    let col = mix(mix(hex('#b4462a'), hex('#cf5f36'), clamp(h / 0.35)), hex('#e9935f'), clamp((h - 0.35) / 0.65));
    col = mix(col, SUN_LIGHT, 0.22 * ss * smooth((h - 0.3) / 0.7));
    if (h > 0.5) glow(X, x, y, r, r * 3.8, hex('#f6dcb4'), 0.28 * (h - 0.5) * vis);
    col = mix(col, [250, 236, 212], (1 - vis) * 0.55);
    this._sunDraw = { x, y, r, col, k: da * smooth((S.sunlit - 0.5) / 0.4) * (1 - S.fog) };   // for the glow on clouds that pass before a bright sun
    X.fillStyle = css(col, da); X.beginPath(); X.arc(x, y, r, 0, 7); X.fill();
    X.strokeStyle = css(mix(col, INK, 0.3), da * 0.85); X.lineWidth = 1.6; X.beginPath(); X.arc(x, y, r - 0.8, 0, 7); X.stroke();   // the key block's line: the sun's own colour, deeper
    if (soft > 0.02) glow(X, x, y, r * 0.5, r * 4.6, [250, 240, 222], soft * 0.6);
  }
  _drawMoon() {
    const { X, W, H, S, DPR } = this, m = this._moonNow, e = this._sunNow.alt;
    if (e > -4 || m.alt < 0) return;
    const vis = (1 - 0.9 * smooth((S.cloud - 0.4) / 0.5)) * (1 - S.fog * 0.6) * clamp((-e - 4) / 6) * clamp(m.alt / 4); if (vis < 0.05) return;
    const x = W * (0.55 + 0.4 * clamp((m.az - 90) / 180)), y = H * 0.64 - clamp(m.alt / 55) * H * 0.5, r = Math.min(W, H) * 0.06, ph = moonPhase(this._now());
    const key = `${r}|${ph.toFixed(2)}`;
    if (!this.moonC || this.moonC.key !== key) {
      const c = document.createElement('canvas'); c.key = key; c.width = c.height = Math.ceil((r * 2 + 4) * DPR);
      const g = c.getContext('2d'); g.scale(DPR, DPR); const o = r + 2, k = Math.cos(ph * 2 * Math.PI), right = ph < 0.5;
      g.fillStyle = 'rgba(239,226,196,.12)'; g.beginPath(); g.arc(o, o, r, 0, 7); g.fill();
      g.fillStyle = '#efe2c4'; g.beginPath(); g.arc(o, o, r, -Math.PI / 2, Math.PI / 2, !right);
      g.ellipse(o, o, Math.max(0.01, Math.abs(k) * r), r, 0, Math.PI / 2, -Math.PI / 2, right ? k > 0 : k <= 0); g.fill();
      this.moonC = c;
    }
    const g = X.createRadialGradient(x, y, r, x, y, r * 3.5); g.addColorStop(0, `rgba(239,226,196,${0.12 * vis})`); g.addColorStop(1, 'rgba(239,226,196,0)');
    X.fillStyle = g; X.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
    X.globalAlpha = vis; X.drawImage(this.moonC, x - r - 2, y - r - 2, this.moonC.width / DPR, this.moonC.height / DPR); X.globalAlpha = 1;
  }
  _drawStars(t) {
    const { X, W, H, S } = this, a = clamp((-this._sunNow.alt - 6) / 8) * clamp(1 - (S.cloud - 0.3) / 0.55) * (1 - S.fog);   // between the clouds the stars show; the clouds are drawn over them if (a <= 0) return;
    if (!this.stars.length) { const R = rng(9); this.stars = Array.from({ length: 70 }, () => ({ x: 0.35 + R() * 0.65, y: R() * 0.5, r: 0.4 + R() * R() * 1.2, p: R() * 6 })); }
    X.fillStyle = '#f3e6cc';
    for (const s of this.stars) { X.globalAlpha = a * (0.4 + 0.3 * Math.sin(t * 0.6 + s.p * 3)); X.beginPath(); X.arc(s.x * W, s.y * H, s.r, 0, 7); X.fill(); }
    X.globalAlpha = 1;
  }

  /* ------------------------------------------------ kasumi bands: clouds, wind, mist */
  _soft(w, h, col, a) {
    const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h * 2); const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, h * 2); g.addColorStop(0, css(col, 0)); g.addColorStop(0.5, css(col, a)); g.addColorStop(1, css(col, 0));
    x.fillStyle = g; x.fillRect(0, 0, w, h * 2); x.globalCompositeOperation = 'destination-in';
    const hg = x.createLinearGradient(0, 0, w, 0); hg.addColorStop(0, 'rgba(0,0,0,0)'); hg.addColorStop(0.28, '#000'); hg.addColorStop(0.72, '#000'); hg.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = hg; x.fillRect(0, 0, w, h * 2); return c;
  }
  _makeBands() {
    const { W, H, V, S } = this, R = rng(13), b = bft(S.wind * 3.6), list = [];
    const nW = b < 3 || this._windStyle() !== 'streep' ? 0 : Math.round((b - 2) * 2), windCol = mix(V.sky[1], [255, 252, 246], 0.75);
    for (let i = 0; i < nW; i++) list.push({ kind: 'wind', y: 0.6 + R() * 0.25, w: 0.14 + R() * 0.2, h: 0.011 + R() * 0.008, x: R() * 1.3 - 0.15, d: 0.9 + R() * 0.6, col: windCol, a: 0.8, layer: 1 + (i % 3) });
    const nM = S.fog < 0.05 ? 0 : Math.round(3 + 5 * S.fog), mistCol = mix(V.sky[1], PAPER, 0.3);
    for (let i = 0; i < nM; i++) {
      const w = W * (0.45 + R() * 0.45), h = H * (0.03 + R() * 0.03) * (S.haze ? 0.8 : 1);
      list.push({ kind: 'mist', y: [0.6, 0.68, 0.77, 0.87][i % 4] + R() * 0.02, w: w / W, h: h / H, x: R() * 1.2 - 0.2, d: 0.3 + R() * 0.3, layer: 1 + (i % 3), img: this._soft(w, h, mistCol, (S.haze ? 0.45 : 0.85) * Math.min(1, S.fog + 0.2)) });
    }
    /* keep the bands where they were when only the weather's details changed */
    if (this.bands.length === list.length) list.forEach((x, i) => { if (this.bands[i].kind === x.kind) x.x = this.bands[i].x; });
    this.bands = list;
  }
  _speed(t, dt) {
    const S = this.S, g = this.gust, ratio = S.gust / Math.max(0.3, S.wind);
    if (ratio > 1.3 && bft(S.gust * 3.6) >= 4) {
      if (t > g.next) { g.t = 0; g.next = t + 5 + Math.random() * 8; this._burst = 2 + Math.round(Math.random()); }
      g.t += dt; g.k = 1 + (ratio - 1) * (g.t < 3 ? Math.sin((Math.PI * g.t) / 3) : 0);
    } else g.k = 1;
    return (4 + S.wind * 5.5) * g.k;
  }
  _windStyle() { return this.cfg.wind || 'vlaag'; }

  /* wind as in Ghibli films and Breath of the Wild: a thin line whose head draws a gently waving path through the air,
     the tail following the same path, now and then curling into a loop (more often in strong wind), then gone.
     Drawn as a woodblock brush line: thin, paper-white, tapering at both ends. Same speed as the old bands. */
  _windStrokes(t, dt, speed) {
    const { X, W, H, S } = this, b = bft(S.wind * 3.6);
    if (!this.strokes) this.strokes = [];
    if (this._windStyle() === 'streep' || b < 3) { this.strokes.length = 0; this._burst = 0; return; }
    const u = H / 602, thick = this.cfg.windWidth === 'dik' ? 2 : 1, dir = S.side;
    const spawn = (y) => {
      const len = W * (0.08 + Math.pow(Math.random(), 1.4) * 0.3), path = len + W * (0.22 + Math.random() * 0.3);
      const kind = Math.random() < (b >= 7 ? 0.6 : b >= 5 ? 0.35 : 0) ? Math.floor(Math.random() * LOOPS.length) : -1;
      const P = windPath(path, path * (0.3 + Math.random() * 0.35), kind, (10 + Math.random() * 6) * u, (3 + Math.random() * 6) * u,
        (2 * Math.PI) / (W * (0.25 + Math.random() * 0.2)), Math.random() * 6);
      this.strokes.push({ x0: dir > 0 ? W * (Math.random() * 0.7 - 0.1) : W * (0.4 + Math.random() * 0.7), y0: (y ?? 0.56 + Math.random() * 0.3) * H,
        P, len, end: P.total, s: 0, d: 0.9 + Math.random() * 0.4, w: (2.2 + Math.random() * 1.0) * u * thick });
    };
    /* few strokes in a light breeze, more as it freshens: 3 Bft one every ~8 s, 6 Bft ~0.7/s, 9 Bft ~1.5/s, plus a gust's strokes from 4 Bft */
    if (this.strokes.length < 2 + b && Math.random() < dt * 0.12 * Math.pow(b - 2, 1.3)) spawn();
    if (this._burst > 0) this._burst = Math.min(this._burst, b <= 3 ? 0 : b <= 4 ? 1 : b <= 6 ? 2 : 3);   // no extra stroke in a light breeze, one at 4 Bft, a few in a gale
    if (this._burst > 0) { const y = 0.6 + Math.random() * 0.2; while (this._burst > 0) { spawn(y + (Math.random() - 0.5) * 0.08); this._burst--; } }
    /* a point on the stroke's path, s pixels from its start */
    const at = (k, s) => {
      const { xs, ys, step } = k.P, f = Math.max(0, Math.min(xs.length - 1.001, s / step)), i = Math.floor(f), r = f - i;
      return [k.x0 + dir * (xs[i] + (xs[i + 1] - xs[i]) * r), k.y0 + ys[i] + (ys[i + 1] - ys[i]) * r];
    };
    X.lineCap = 'round';
    const col = mix(this.V.sky[1], [255, 252, 246], 0.4);   // close to the sky's own light, so the strokes whisper rather than draw the eye
    this.strokes = this.strokes.filter((k) => k.s - k.len < k.end);
    /* each stroke is one filled ribbon (no separate segments, so no beads where pieces overlap): a long thin tail
       that swells to its fullest just behind the head and ends in a soft point */
    const brush = (q) => (q < 0.72 ? Math.pow(q / 0.72, 1.3) : Math.pow((1 - q) / 0.28, 0.55));
    for (const k of this.strokes) {
      k.s += speed * 2.2 * k.d * dt;
      const end = k.end, head = Math.min(k.s, end), tail = Math.max(0, k.s - k.len);
      if (head - tail < 2) continue;
      const grow = Math.min(1, (head - tail) / k.len);                   // a stroke that is still being drawn or running out is thinner
      const N = Math.min(90, 10 + Math.ceil((head - tail) / 5)), P = [];
      for (let i = 0; i <= N; i++) P.push(at(k, tail + ((head - tail) * i) / N));
      const L = [], Rt = [];
      for (let i = 0; i <= N; i++) {
        const a = P[Math.max(0, i - 1)], c = P[Math.min(N, i + 1)], dx = c[0] - a[0], dy = c[1] - a[1], n = Math.hypot(dx, dy) || 1;
        const hw = 0.5 * k.w * (0.35 + 0.65 * grow) * brush(i / N), nx = (-dy / n) * hw, ny = (dx / n) * hw;
        L.push([P[i][0] + nx, P[i][1] + ny]); Rt.push([P[i][0] - nx, P[i][1] - ny]);
      }
      X.fillStyle = css(col, 0.42 * (0.25 + 0.75 * grow));
      X.beginPath(); X.moveTo(L[0][0], L[0][1]);
      for (let i = 1; i <= N; i++) X.lineTo(L[i][0], L[i][1]);
      for (let i = N; i >= 0; i--) X.lineTo(Rt[i][0], Rt[i][1]);
      X.closePath(); X.fill();
    }
  }

  /* hanafubuki and falling leaves: while the blossom or the autumn colour is at its strongest and there is a breeze, a few
     petals or leaves are carried across the scene with the wind, tumbling as they go. Calm days have none */
  _drawDrift(t, dt, speed) {
    const { X, W, H, S, V } = this, D = V.drift, b = bft(S.wind * 3.6), u = H / 602;
    if (!this.drift) this.drift = [];
    const on = D && D.a > 0.45 && b >= 2 && this.cfg.vallen !== '0' && !S.type;
    const want = on ? Math.round((3 + b * 2) * clamp((D.a - 0.45) / 0.35)) : 0;
    const make = (x) => ({ x: x ?? (S.side > 0 ? -12 * u : W + 12 * u), y: H * (0.42 + Math.random() * 0.4), vy: (6 + Math.random() * 10) * u, d: 0.8 + Math.random() * 0.7,
      ph: Math.random() * 6, f: 1.2 + Math.random() * 1.6, spin: (Math.random() - 0.5) * 6, rot: Math.random() * 6, c: D.cols[Math.floor(Math.random() * D.cols.length)],
      s: (D.kind === 'leaf' ? 6 : 4.6) * u * (0.8 + Math.random() * 0.5), age: 0 });
    if (on && !this.drift.length && !this._driftSeeded) { for (let i = 0; i < want / 2; i++) this.drift.push(make(Math.random() * W)); this._driftSeeded = true; }
    if (this.drift.length < want && Math.random() < dt * 0.25 * (b - 1)) this.drift.push(make());
    for (const p of this.drift) {
      p.age += dt; p.rot += p.spin * dt;
      p.x += S.side * speed * 1.6 * p.d * dt + Math.sin(t * p.f + p.ph) * 14 * u * dt;
      p.y += p.vy * dt + Math.cos(t * p.f * 1.3 + p.ph) * 10 * u * dt;
    }
    this.drift = this.drift.filter((p) => p.x > -20 * u && p.x < W + 20 * u && p.y < H + 10);
    for (const p of this.drift) {
      const a = Math.min(1, p.age * 1.5) * 0.9, flip = Math.abs(Math.cos(p.rot * 0.7)) * 0.75 + 0.25;
      X.save(); X.translate(p.x, p.y); X.rotate(p.rot); X.scale(1, flip); X.fillStyle = css(p.c, a); X.beginPath();
      if (D && D.kind === 'leaf') { X.moveTo(-p.s, 0); X.quadraticCurveTo(0, -p.s * 0.75, p.s, 0); X.quadraticCurveTo(0, p.s * 0.75, -p.s, 0); }
      else X.ellipse(0, 0, p.s, p.s * 0.62, 0, 0, 7);
      X.fill(); X.restore();
    }
  }

  _drawBands(layer, dt, speed) {
    const { X, W, H, S } = this;
    for (const b of this.bands) {
      if (b.layer !== layer) continue;
      b.x += (S.side * (b.kind === 'wind' ? speed * 2.2 : speed) * b.d * dt) / W;
      if (S.side > 0 && b.x > 1.1) b.x = -b.w - 0.05;
      if (S.side < 0 && b.x < -b.w - 0.1) b.x = 1.05;
      const x = b.x * W, y = b.y * H, w = b.w * W, h = Math.max(2, b.h * H);
      if (b.kind === 'mist') { X.drawImage(b.img, x, y - b.img.height / 2); continue; }
      const edge = clamp(Math.min((b.x + b.w + 0.05) * 4, (1.1 - b.x) * 4)), dir = S.side, lead = dir > 0 ? x + w : x, tail = dir > 0 ? x : x + w;
      X.fillStyle = css(b.col, b.a * edge);
      X.beginPath(); X.moveTo(tail, y);
      X.quadraticCurveTo(lead - dir * w * 0.25, y - h * 0.95, lead - dir * h * 0.4, y - h * 0.5);
      X.arc(lead - dir * h * 0.4, y, h * 0.5, -Math.PI / 2, Math.PI / 2, dir < 0);
      X.quadraticCurveTo(lead - dir * w * 0.3, y + h * 0.6, tail, y); X.fill();
    }
  }

  /* ------------------------------------------------ clouds */
  /* which clouds the weather calls for. From KNMI: cover (bewolking), cloud base (wolkendekhoogte), visibility, wind,
     sunshine and radiation; from the sky: season and the sun's height. KNMI measures no cloud types, so the type is read
     from these, the way you would read the sky outside:
     - cumulus (stapelwolk) on a warm-season day with the sun high, from late morning until two hours before sunset, base 0.4-2.2 km;
     - otherwise a layer of strung masses (strook), in wind of 4 Bft or more a cloud street (geregen);
     - base above 2.5 km: thin high cloud; a milky veil of high cloud when the sun is weak while little cloud is measured (sluier);
     - a low base or poor visibility: a bank on the horizon; overcast: a grey deck (light grey when high, dark when low or raining);
     - fog or a cloud base in the fog: no clouds, only mist.
     Few clouds: one small form; half cover: a few large forms with a row further off, smaller towards the horizon. */
  _cloudPlan() {
    const { S, D, W, H } = this, e = this._sunNow.alt, now = this._now(), sd = this._sd || {}, c = S.cloud, doy = this._doy ?? 180;
    const base = D ? D.base : null, vis = D && D.vis != null ? D.vis : 30000, wet = !!S.type || S.storm, sl = S.sluier || 0;
    const P = { key: 'none', oc: null, soft: 0, milk: 0, grey: 0, kind: 'geen' };
    if ((c < 0.05 && !sl) || S.lowCloud || S.fog > 0.4) return P;
    P.grey = clamp(clamp((c - 0.55) / 0.3) * 0.35 + (wet ? 0.6 : 0) + (S.haze ? 0.2 : 0) + (vis < 10000 ? 0.1 : 0), 0, 0.75);   // a shower cloud is heavier and greyer
    if (c >= 0.85 || (wet && c >= 0.7)) { P.oc = base != null && base > 2500 && !wet ? 'hoog' : 'laag'; P.kind = P.key = 'dek-' + P.oc; P.soft = P.oc === 'hoog' ? 0.5 : 0; return P; }
    const windy = bft(S.wind * 3.6) >= 4, high = base != null && base > 2500, bankOn = (base != null && base < 800) || vis < 10000;
    const conv = doy >= 91 && doy <= 273 && e > 12 && sd.rise && sd.set && now > sd.rise + 2.5 * 36e5 && now < sd.set - 2 * 36e5 && !high && (base == null || (base >= 400 && base <= 2200));
    const n = c < 0.15 ? 1 : c < 0.4 ? 2 : 3;
    const kind = sl > 0 && n < 3 ? 'sluier' : high ? 'hoog' : conv ? (n === 3 && doy >= 152 && doy <= 243 && (S.temp ?? 0) >= 20 ? 'zomer' : 'stapel') : 'strook';
    if (sl > 0) { P.milk = sl; P.soft = 0.5 * sl; }
    P.kind = kind; P.key = [kind, n, windy, bankOn, W, H, Math.floor(new Date(now).setHours(0, 0, 0, 0) / 864e5)].join('|');
    P.make = (F, R, vary = () => 1) => {
      const J = (v, k) => v + (R() - 0.5) * k, out = [];
      /* variety: every cloud gets its own form, and a new one each time it drifts back in (vary(q) differs per cloud and per pass).
         A big cumulus is sometimes flat and broad (humilis), a long stratocumulus band sometimes broken in two (flarden).
         Place and extent stay the same; these never draw from R, so the layout doesn't shift with the form */
      let q = 0;
      const st = (cx, y, w, h) => { const v = vary(q++); return v < 0.4 && h > H * 0.1 ? F.stapel(cx, y, w * 1.15, h * 0.6, { flat: true }) : F.stapel(cx, y, w, h); };
      const band = (x0, x1, y, h) => { const v = vary(q++); if (v >= 0.45 || x1 - x0 < h * 16) return F.strook(x0, x1, y, h);
        const n = Math.max(3, Math.round((x1 - x0) / (h * 3.2))), gw = Math.max(1.3 / n, 0.1), v2 = vh(Math.floor(v * 4294967296)), c = v2 < 0.5 ? 0.3 + v2 * 0.24 : 0.58 + (v2 - 0.5) * 0.24;
        return F.strook(x0, x1, y, h, { gap: [c - gw / 2, c + gw / 2] }); };
      if (kind === 'sluier') { out.push(F.hoog(W * J(0.4, 0.1), W * 1.04, H * 0.14, H * 0.02, { alpha: 0.5 }), F.hoog(W * J(0.3, 0.1), W * 0.72, H * 0.26, H * 0.016, { alpha: 0.4 }));
        if (c >= 0.15) out.push(F.strook(W * 0.55, W * 0.95, H * 0.38, H * 0.04)); }
      else if (kind === 'hoog') [[0.3, 0.98, 0.09, 0.03], [0.55, 1.06, 0.2, 0.026], [0.38, 0.8, 0.31, 0.022]].slice(0, n).forEach(([a, b, y, h]) => out.push(F.hoog(W * J(a, 0.08), W * b, H * J(y, 0.03), H * h)));
      else if (kind === 'zomer') out.push(F.stapel(W * J(0.7, 0.06), H * 0.52, W * 0.3, H * 0.26), F.stapel(W * 0.96, H * 0.57, W * 0.12, H * 0.07), F.stapel(W * 0.52, H * 0.59, W * 0.07, H * 0.04));
      else if (kind === 'stapel') {
        /* fair weather: never one lonely cloud, but one cumulus with two small ones far off, low over the horizon. A sunny sky keeps its sun free.
           Smaller means farther away, so a small cloud always stands lower than a big one */
        if (n === 1) { const sx = this._sunX() / W, c0 = J(0.76, 0.14), near = Math.abs(c0 - sx) < 0.14, cx = near ? clamp(sx + (sx > 0.78 ? -0.1 : 0.08), 0.62, 0.88) : c0;
          out.push(st(W * cx, H * (near ? 0.47 : J(0.4, 0.04)), W * 0.2, H * 0.13), st(W * J(0.6, 0.04), H * 0.56, W * 0.09, H * 0.035), st(W * J(0.97, 0.03), H * 0.53, W * 0.065, H * 0.026)); }
        else if (n === 2) out.push(st(W * J(0.7, 0.1), H * J(0.44, 0.04), W * 0.17, H * 0.12), windy ? F.geregen(W * 0.42, W * 1.08, H * 0.52, H * 0.05, 5, 0.06) : F.geregen(W * 0.5, W * 0.98, H * 0.55, H * 0.04, 3, 0.02));
        else out.push(st(W * J(0.77, 0.06), H * 0.4, W * 0.4, H * 0.18), st(W * J(0.5, 0.04), H * 0.45, W * 0.1, H * 0.035), F.geregen(W * 0.48, W * 1.08, H * 0.53, H * 0.05, windy ? 5 : 3));
      } else if (windy) {
        if (n === 1) out.push(F.geregen(W * 0.5, W * 0.95, H * 0.3, H * 0.05, 3, 0.04));
        else out.push(F.geregen(W * 0.42, W * 1.08, H * 0.46, H * 0.065, 5, 0.1), band(W * 0.55, W * 1.04, H * 0.16, H * 0.05));
        if (n === 3) out.push(F.geregen(W * 0.58, W * 1.1, H * 0.3, H * 0.045, 4, 0.04));
      } else {
        /* one band leads (near, big), the others are smaller and lower, so farther away: no two alike */
        if (n === 1) out.push(band(W * J(0.55, 0.1), W * 0.92, H * J(0.2, 0.06), H * 0.065), band(W * 0.64, W * 0.88, H * 0.47, H * 0.03));
        else if (n === 2) out.push(band(W * 0.46, W * 1.08, H * 0.17, H * 0.085), band(W * 0.58, W * 0.94, H * 0.45, H * 0.04));
        else out.push(band(W * 0.44, W * 1.08, H * 0.15, H * 0.085), F.geregen(W * 0.56, W * 1.04, H * 0.36, H * 0.05, 4), band(W * 0.5, W * 0.8, H * 0.49, H * 0.034));
      }
      if (bankOn) out.push(F.bank(W * J(0.4, 0.2), H * 0.06));
      return out;
    };
    return P;
  }
  _sunPos() {
    const { W, H, V } = this, e = this._sunNow.alt, sd = this._sd || { max: 30 };
    return { x: this._sunX(), y: H * 0.64 - (e / Math.max(10, sd.max)) * H * 0.44, r: Math.min(W, H) * (0.075 + 0.015 * V.golden) };
  }
  /* the cloud colours of the moment: day (light from above), the low glow (light from below) and night, mixed by the sun's height */
  _cloudTones() {
    const { V, S, H } = this, e = V.e, g = (this._plan || {}).grey || 0, at = this._skyAt, cache = new Map(), tw = V.twi;
    const ev = smooth((5 - e) / 6) * smooth((e + 8) / 5), nt = smooth((-e - 3) / 5), dim = 0.55 + 0.45 * clamp((e + 6) / 6), gold = V.golden || 0;
    const wet = S.type && S.type !== 'snow' ? S.intensity : 0, pw = (1 - wet) * (1 - (S.fog || 0)) * (1 - smooth((S.cloud - 0.6) / 0.3));
    const glow = mix(CLD.PINK, tw.raw || tw.band, tw.pm ? 0.25 : 0.6), { PAPER: PA, SLATE: SL, VIOLET: VI, DEEP } = CLD, SUNW = [252, 250, 244], sl = clamp(S.sunlit ?? 1);
    /* a low sun before the glow takes over: the lit faces turn golden peach, more so in the evening */
    const peach = mix([250, 212, 168], tw.raw || tw.band, tw.pm ? 0.3 : 0.15), gk = gold * (1 - g) * 0.65;
    return { ev, sun: this._sunPos(), direct: sl * (1 - g * 0.5) * clamp((e - 2) / 6), tones: (y, heap) => {
      const key = y * 2 + (heap ? 1 : 0); let t = cache.get(key); if (t) return t;
      const s = at(Math.min(0.8, y / H)), p = mix(mix(s, VI, 0.35), glow, pw);
      /* a cloud is lit by two lights: the sun on the faces turned to it, the sky itself everywhere else. So the lit faces take the
         sun's colour (white, golden when low), the body and shade take the colour of the sky around them, a little greyer and
         darker the heavier the cloud. Without direct sun (veiled, a shower) the lit faces sink towards the body: soft diffuse light */
      const dir = sl * (1 - g * 0.6), sunC = mix(SUNW, peach, gk);
      const lit = mix(mix(sunC, s, 0.1 + g * 0.35), mix(s, SUNW, 0.5 - g * 0.3), 1 - dir);
      const body = mix(mix(s, SUNW, 0.42 - g * 0.22), SL, 0.05 + g * 0.18);
      const shade = mix(mix(s, SL, (heap ? 0.24 : 0.2) + g * 0.28), SUNW, 0.08);
      const day = [shade, mix(body, lit, 0.15 * dir), lit];
      day[1] = mix(day[1], peach, gk * 0.25);
      /* air between us and the cloud: the lower in the sky (so the farther away), the more its tones melt into the sky behind,
         as in Hasui's distances. Not see-through: the tones themselves come closer to the sky, so the print stays opaque */
      const ap = 0.08 + 0.22 * smooth((y / H - 0.12) / 0.45);
      for (let i = 0; i < 3; i++) day[i] = mix(day[i], s, ap * [0.8, 1, 0.9][i]);
      const night = [mix(s, [44, 48, 60], 0.3), mix(s, [96, 102, 120], 0.3), mix(s, [170, 168, 162], 0.3)];   // at night a little lighter than the sky, as the clouds over the Dutch towns are
      const eve = [mix(mix(s, VI, 0.45), DEEP, g * 0.3), mix(mix(s, p, 0.45), VI, 0.15), mix(p, PA, 0.25)].map((c) => c.map((v) => v * dim));
      t = { a: day.map((c, i) => mix(c, night[i], nt)), e: eve }; cache.set(key, t); return t;
    } };
  }
  /* a new plan: work the new clouds out a little per frame, then crossfade from the old ones. Same plan: only new colours */
  _cloudsUpdate() {
    const P = this._plan; if (!P) return;
    if (P.key !== this._cloudKey) {
      this._cloudKey = P.key;
      /* pass 0 is the first form of every cloud; a cloud that drifts back in asks for its next pass (see _reform) */
      const mk = this._mk = (pass) => P.make ? P.make(cloudForms(rng(strHash(P.key + (pass ? '/' + pass : ''))), this.W, this.H, (x) => this._ridgeY(0, x), (() => { const s = this._sunPos(); return [s.x, s.y]; })()),
        rng(strHash(P.key + '/plek')), (i) => vh(strHash(P.key + '/vorm/' + i + '/' + pass))) : [];
      const specs = mk(0), self = this; this._reformQ = []; this._jobs.reform = null;
      this._jobs.build = (function* () {
        const out = [], gen = self._vGen;
        for (const sp of specs) { const C = self._cloudTones(), img = yield* cloudColour(sp, C); if (!img) continue;
          const yc = img.y0 + img.h / 2; out.push({ ...img, parts: sp.parts, off: 0, flip: false, gen: 1, idx: specs.indexOf(sp), pass: 0, d: sp.still ? 0 : 0.35 + 0.65 * clamp(1 - yc / (self.H * 0.6)) }); }
        const t = performance.now(), first = !self.clouds.length && !self.cloudsOld.length;
        self.cloudsOld = self.clouds.map((c) => ({ ...c, fadeOut: t })); self.clouds = out; out.forEach((c) => { c.fadeIn = t; c.fadeDur = first ? 4000 : 12000; });
        self.cloudsOld.forEach((c) => { c.fadeDur = 12000; });
        if (self._vGen !== gen) self._cloudsUpdate();                 // the sky moved on while these were worked out: colour them again
      })();
      this._jobs.colour = null;
    } else if (this.clouds.length) {
      const self = this, list = this.clouds;
      this._jobs.colour = (function* () {
        const C = self._cloudTones(), fresh = [];
        for (const cl of list) fresh.push(yield* cloudColour(cl, C));
        const t = performance.now(); list.forEach((cl, i) => { if (!fresh[i]) return; cl.c0 = cl.c; cl.c = fresh[i].c; cl.cfT = t; cl.gen++; });
      })();
    }
  }
  /* a cloud that left the sky comes back in another form: the same place in the plan, a new pass of its shape (and maybe the other
     variant). It is worked out while it is still outside the frame; if that takes too long it comes back mirrored instead */
  _reform(cl) {
    if (!this._mk || cl.idx == null || cl.idx < 0) return;
    cl.pass++; this._reformQ.push(cl);
    if (this._jobs.reform) return;
    const self = this;
    this._jobs.reform = (function* () {
      while (self._reformQ.length) { const old = self._reformQ.shift(), sp = self._mk(old.pass)[old.idx]; if (!sp) continue; sp.off = old.off;   // where it is now, for the backlight
        const img = yield* cloudColour(sp, self._cloudTones()), i = self.clouds.indexOf(old); if (!img || i < 0) continue;
        const left = old.x0 + old.off, W = self.W, side = self.S.side;
        if (left < W && left + old.w > 0) continue;                                      // already back in sight: keep the mirrored one this time
        const nl = side > 0 ? left + old.w - img.w : left;                              // stay just as far outside the frame
        self.clouds[i] = { ...old, ...img, parts: sp.parts, off: nl - img.x0, flip: false, c0: null, gen: old.gen + 1 }; }
    })();
  }
  /* MOCK: clouds as two painted screens, like flats in a theatre: one hangs from the top edge, one rises from the horizon.
     Each is one wide painted sheet that slides on its own (the top one faster: nearer), wrapping without a seam.
     After Hasui: flat dark bodies, torn edges, and a bright rim where the edge faces the sun or moon */
  _screen(which) {
    /* As a woodblock print (Hasui, summer day). A cloud is built of many bulges laid over each other, the lower ones first.
       Each bulge is printed in flat inks only: grey for its body, a cream-pink cap where its top catches the sun, and a thin
       vein of bare paper around it where it meets the next. Big bulges in the core, small ones at the edges and on top;
       the tops of the cloud come out almost all cream, the bases grey. No gradients: just the cut edges of the blocks */
    const { W, H, S } = this, near = which === 'near', deck = which === 'deck' || near, cover = deck ? clamp(S.cloud ?? 0.5) : Math.min(clamp(S.cloud ?? 0.5), 0.45), top = which === 'top' || deck, far = which === 'far', R = rng(near ? 41 : deck ? 23 : top ? 7 : 19); let layer = 'hor';   // 'hor' and 'far' are the two halves of the horizon screen: built alike, each keeps only its own rows
    const TW = Math.round(W * (near ? 3.2 : 2)), h = Math.round(H * (near ? 0.34 : deck ? 0.52 : top ? 0.42 : 0.46)), c = document.createElement('canvas'), ext = top ? 0 : Math.round(H * 0.12), pad = top ? 0 : Math.round(H * 0.1); c.width = TW; c.height = h + ext + pad;   // pad: headroom over the horizon sheet, so a tall tower is not cut off   // the horizon sheet runs on below the far ridge, so its haze closes the sky down to the land
    const g = c.getContext('2d'), B = []; g.translate(0, pad);
    /* a mass: an ellipse filled with bulges of very different sizes (a few big, many small); on its upper rim the bulges are
       bigger, so the silhouette has the big rounded lobes of the print; flat = squashed (strata) */
    const cores = [];
    const mass = (cx, cy, rx, ry, rb, flat = 1, dens = 1) => { const B0 = B.length; cores.push([cx, cy, rx * 0.8, ry * 0.75, layer]); const n = Math.round(rx * ry / (rb * rb * flat) * 4.8 * dens);
      for (let k = 0; k < n; k++) { const a = R() * Math.PI * 2, d = Math.sqrt(R()), x = cx + Math.cos(a) * d * rx, y = cy + Math.sin(a) * d * ry, up = Math.sin(a) < -0.2 && d > 0.7;
        const sz = Math.pow(R(), 1.8) * 1.3 + 0.45;                               // mostly small, a few big
        if (sz < 0.72 && !(up && d > 0.85) && (k & 1)) { R(); R(); R(); R(); continue; }   // minimal: half the small inner bulges go, the outline keeps its lobes
        B.push({ x, y, r: rb * sz * (up ? 1.35 : 1.1 - 0.4 * d), f: flat, top: clamp((cy - y) / ry * 0.5 + 0.5), ph: R() * 6, ph2: R() * 6, gs: 0.6 + R() * 0.3, u: (x - cx) / rx, v: (y - cy) / ry, j: R() }); } for (let q = B0; q < B.length; q++) B[q].L = layer; };
    /* a cumulus: a broad flat base and a tower of two or three tiers, each narrower, leaning a little */
    const cumulus = (cx, base, w, hgt) => { mass(cx, base, w * 0.5, hgt * 0.13, 12, 0.75);
      let y = base - hgt * 0.12, ww = w * 0.36, x = cx + (R() - 0.5) * w * 0.25; const tiers = 2 + Math.round(R());
      for (let t = 0; t < tiers; t++) { const th2 = hgt * (0.34 - t * 0.06); mass(x, y - th2 * 0.45, ww, th2 * 0.55, 16 - t * 2); if (R() < 0.7) mass(x + ww * (R() < 0.5 ? -0.9 : 0.9), y - th2 * 0.2, ww * 0.5, th2 * 0.35, 12);
        y -= th2 * 0.85; ww *= 0.7; x += (R() - 0.35) * ww * 0.5; } };
    if (near) {
      /* zwaar bewolkt, the nearest screen: now and then one big thick cloud passes right overhead, so close that only its
         underside shows below the top edge. One wide mass, lobes far bigger than the pack's, its base hanging lowest in the
         middle and lifting toward both ends; the rest of the sheet is empty, so it comes by once a long while. It is the
         nearest thing in the sky, so it slides fastest */
      const x0 = TW * 0.08, L = W * 1.15, wv = (u) => Math.sin(Math.PI * u);
      this._nearSpan = [x0, x0 + L];
      layer = 'band'; for (let x = x0 + L * 0.1; x < x0 + L * 0.9; x += L * (0.1 + R() * 0.05)) mass(x, h * 0.04, L * 0.08, h * 0.12, 40, 0.62, 0.35);
      layer = 'hor';
      [[0.22, 0.14, 52, 0.66, 0.0], [0.4, 0.12, 46, 0.62, 0.25], [0.56, 0.1, 40, 0.58, 0.5], [0.7, 0.08, 34, 0.54, 0.75]].forEach(([ry, t, rb, f, need]) => {
        let x = x0 + R() * 30; while (x < x0 + L) { const u = (x - x0) / L, Ls = L * (0.08 + R() * 0.1);
          if (wv(clamp(u + Ls / L / 2)) > need + (R() - 0.5) * 0.15) { const m = Math.max(1, Math.round(Ls / 140)); for (let q = 0; q < m; q++) { const sx = x + (q + 0.5) * Ls / m, env = Math.sin(Math.PI * (q + 0.5) / m);
            mass(sx, h * ry + (R() - 0.5) * h * 0.04, Ls / m * 0.6, h * t * (0.6 + 0.5 * env), rb, f, 0.6); } }
          x += Ls * (0.85 + R() * 0.2); } });
    } else if (deck) {
      /* zwaar bewolkt: a second hanging screen, behind the clouds of the basis: a closed pack of cloud along the top edge,
         printed in the same bulges. Its upper part is one shut mass of broad flat lobes; its lower edge hangs down unevenly,
         in long tongues and shallow bays (a slow wave, not a row), and a few loose rags trail under it */
      const wv = (x) => 0.55 * Math.sin(x / TW * 6.2832 * 2 + 0.8) + 0.3 * Math.sin(x / TW * 6.2832 * 5 + 2.1) + 0.15 * Math.sin(x / TW * 6.2832 * 11 + 4.0);
      /* built as the clouds of the basis are: rows of masses, each a string of lobed bulges, fat in the middle and thin at the
         ends, big lobes on their upper rim. Overhead (top) the rows are big and close up into one shut pack; lower down they
         lie further off: smaller, flatter, with gaps, and the lowest rows only where the slow wave lets the pack hang down */
      /* overhead, the base of the pack: one shut grey plane with a few broad lobes on its lower edge */
      layer = 'band'; for (let x = R() * 60; x < TW + 60; x += TW * (0.07 + R() * 0.04)) mass(x, h * (0.04 + R() * 0.04), TW * (0.06 + R() * 0.03), h * (0.1 + R() * 0.03), 30, 0.62, 0.35);
      layer = 'hor';
      [[0.2, 0.08, 20, 0.66, -9], [0.3, 0.068, 18, 0.62, -9], [0.4, 0.056, 15, 0.58, -9], [0.5, 0.046, 13, 0.54, -9], [0.6, 0.038, 11, 0.5, -0.45], [0.7, 0.03, 10, 0.46, 0.05], [0.79, 0.024, 9, 0.42, 0.45]].forEach(([ry, t, rb, f, need], k) => {
        let x = R() * 60; while (x < TW) { const L = TW * (0.05 + Math.pow(R(), 1.4) * 0.16), yy = h * ry + (R() - 0.5) * h * 0.03;
          if (wv(x + L / 2) > need) { const m = Math.max(1, Math.round(L / 100)); for (let q = 0; q < m; q++) { const sx = x + (q + 0.5) * L / m, env = Math.sin(Math.PI * (q + 0.5) / m);
            mass(sx, yy + (R() - 0.5) * 6, L / m * 0.6, h * t * (0.55 + 0.6 * env), rb, f, 0.8); } }
          x += L + TW * (0.004 + R() * 0.02 * (k + 1)); } });
    } else if (cover < 0.25) {
      /* a fine summer day with a few clouds: no hanging screen and no rows; one small fair-weather cumulus at middle
         distance, a flat base and a rounded crown of two tiers, broader than tall; the far screen keeps only its haze */
      if (top) { layer = 'solo'; const cx = TW * 0.335, base = h * 0.84, w = TW * 0.085; this._soloY = [base - h * 0.25, base + h * 0.04, cx, w];
        /* built as the clouds of the half-cloudy screen are: masses of overlapping bulges. Where many bulges lie over one
           another the cloud is thick and dense, so it is white; at its edges and along its base it is thin, a single bulge,
           so it lets the blue through. A broad, slightly uneven base, a crown of two tiers leaning a little from the sun */
        mass(cx, base, w * 0.52, h * 0.05, 11, 0.6, 0.6);                                       // the base: broad, thin, softly ragged
        mass(cx - w * 0.05, base - h * 0.08, w * 0.36, h * 0.075, 15, 1, 0.9);                   // the body: thick
        mass(cx + w * 0.2, base - h * 0.05, w * 0.18, h * 0.05, 13, 1, 0.7);                    // a shoulder toward the sun
        mass(cx - w * 0.3, base - h * 0.035, w * 0.16, h * 0.04, 11, 0.85, 0.6);                   // a lower shoulder away from it
        mass(cx - w * 0.08, base - h * 0.155, w * 0.2, h * 0.06, 15, 1, 0.8);                    // the crown
        mass(cx + w * 0.04, base - h * 0.205, w * 0.1, h * 0.04, 13, 1, 0.7);
        mass(cx + w * 0.14, base - h * 0.115, w * 0.11, h * 0.05, 14, 1, 0.8); }                // a step between crown and shoulder, so the crown slopes down instead of a wall                  // the top bulge
    } else if (top) { const n = 2 + Math.round(cover * 2);
      for (let k = 0; k < n; k++) { const cx = (k + 0.25 + R() * 0.5) / n * TW, w = TW / n * (0.32 + cover * 0.2 + R() * 0.12);
        if (k % 2 === 0) cumulus(cx, h * (0.7 + R() * 0.15), w, h * (0.55 + R() * 0.25));
        else { const y = h * (0.35 + R() * 0.25); mass(cx, y, w * 0.45, h * 0.06, 11, 0.65); mass(cx + w * 0.2, y - h * 0.05, w * 0.22, h * 0.06, 13, 0.8); } }   // a looser drift
    } else {
      /* strata: segments of very different length, each thick in the middle and thin at the ends, rows overlapping a little,
         flatter, smaller and closer towards the horizon, the last ones mere streaks */
      [[0.5, 0.05, 13, 0.6], [0.62, 0.042, 11, 0.55], [0.72, 0.034, 9, 0.5], [0.8, 0.028, 8, 0.45], [0.87, 0.022, 7, 0.4], [0.93, 0.016, 6, 0.35]].forEach(([ry, t, rb, f], k) => { layer = k < 3 ? 'hor' : 'far';
        let x = R() * 80; while (x < TW) { const L = TW * Math.pow(R(), 1.5) * 0.3 * (0.6 + cover * 0.8) + 40, yy = h * ry + (R() - 0.5) * h * 0.03;
          const m = Math.max(1, Math.round(L / 90)); for (let q = 0; q < m; q++) { const sx = x + (q + 0.5) * L / m, env = Math.sin(Math.PI * (q + 0.5) / m); mass(sx, yy + (R() - 0.5) * 4, L / m * 0.6, h * t * (0.5 + 0.6 * env) * (0.7 + cover * 0.5), rb, f, 0.8); }
          x += L + TW * (0.005 + R() * 0.06) * (1.5 - cover); } });
      layer = 'hor'; for (const [tx, sc] of [[0.18, 0.7], [0.56, 1], [0.86, 0.6]]) cumulus(tx * TW, h * 0.5, TW * 0.09 * sc, h * 0.55 * sc * (0.6 + cover * 0.6));
    }
    if (!top) { const want = far ? 'far' : 'hor'; for (let q = B.length - 1; q >= 0; q--) if (B[q].L !== want) B.splice(q, 1);
      for (let q = cores.length - 1; q >= 0; q--) if (cores[q][4] !== want) cores.splice(q, 1); }
    B.sort((p, q) => q.y - p.y);
    const fillCores = (col) => { g.fillStyle = col; for (const [x, y, rx, ry, cl] of cores) if (cl !== 'solo') for (const o of [-TW, 0, TW]) { g.beginPath(); g.ellipse(x + o, y, rx, ry, 0, 0, 7); g.fill(); } };                                         // the lower ones first; the upper caps lie over them
    const sky = this.V.sky, tw = this.V.twi && this.V.twi.a > 0.1 ? this.V.twi.band : null;
    let paper = tw ? mix([252, 240, 228], tw, 0.3) : [252, 246, 238], blush = tw ? mix([255, 222, 200], tw, 0.4) : [252, 232, 222];
    let g1 = mix(mix(mix(sky[1], [196, 205, 218], 0.55), sky[0], 0.1), [204, 194, 188], 0.4);
    let g2 = mix(mix(mix(sky[0], [158, 172, 192], 0.55), INK, 0.04), [172, 160, 158], 0.38);
    { const ww = [236, 226, 218]; g1 = mix(g1, ww, 0.18); g2 = mix(g2, ww, 0.12); }
    /* mock 5, zwaar bewolkt: the pack's tone means how much light comes through it (measured radiation against a clear sky).
       A thin summer pack is a warm pearl white with grey only at the bases; a thick dull pack is a warm grey. The clouds of
       the basis take the same light: no blush and no sunlit cream under a shut pack */
    const OC = clamp(S.cloud ?? 0.5) >= 0.8, BR = OC ? clamp(((S.clearness ?? 0.3) - 0.2) / 0.4) : 1;
    if (OC) { paper = mix(mix(g1, [234, 226, 216], 0.5), [250, 244, 234], BR); blush = paper;
      g1 = mix(g1, [228, 218, 208], 0.15 + 0.5 * BR); g2 = mix(mix(g2, [136, 126, 124], 0.5 * (1 - BR)), [200, 186, 176], 0.25 + 0.3 * BR); }   // mock 6: a dull pack keeps its contrast: pale crowns, deep warm bases   // lighter, warmer greys: a sunny cloud, not a threatening one   // warm greys: a touch of taupe and mauve in the sky's grey
    const hz = top ? 0.05 : 0.2, C = (col) => css(mix(col, sky[2], hz));
    const path = (b, dx, dy) => { const n = Math.max(24, Math.round(b.r * 1.2)); g.beginPath();
      for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2, rr = b.r * (1 + (b.L === 'solo' ? 0.45 : 1) * (0.13 * Math.sin(3 * a + b.ph) + 0.08 * Math.sin(5 * a + b.ph2) + 0.05 * Math.sin(9 * a + b.ph * 2)));
        const x = b.x + dx + Math.cos(a) * rr, y = b.y + dy + Math.sin(a) * rr * b.f; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); };
    /* the light: towards the sun's side (it is low and to the right in the afternoon), a little from above */
    const sxs = Math.sign(this._sunPos().x - W * 0.5) || 1, LX0 = 0.8 * sxs, LY0 = -0.6, LX = LX0, LY = LY0;
    const g0 = mix(g1, paper, 0.42), HAZE = top ? mix(mix(sky[2], sky[1], 0.55), SLATE, 0.12) : mix(sky[2], sky[1], 0.45),   // low down the haze is the sky's own colour, not a slate grey
      OY = top ? (near ? -H * 0.06 : deck ? -H * 0.03 : H * 0.02) : H * 0.66 - h;
    const bandC = mix(mix(g1, g2, 0.6), mix(paper, g1, 0.45), BR);
    fillCores(C(deck ? bandC : g1));
    if (near) { const [a0, a1] = this._nearSpan; g.fillStyle = C(mix(bandC, g2, 0.25)); g.fillRect(a0 + (a1 - a0) * 0.12, 0, (a1 - a0) * 0.76, h * 0.12); }
    else if (deck) { g.fillStyle = C(bandC); g.fillRect(0, 0, TW, h * 0.19); }   // overhead the pack is shut: no sky between its lobes
    const haze = () => {
      /* the haze: low on the horizon the rows close up into a misty wash that runs down behind the far ridge, so no strip of
         open sky is left above the land. Printed the way a printer would: a few flat tiers with a torn upper edge, each
         lower one denser, and across them some long darker smears and a paler one, so the haze has a rhythm, not one blur */
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      const Rh = rng(31), wash = mix(mix(g1, g2, 0.4), HAZE, 0.8), dark = mix(mix(wash, sky[0], 0.45), g2, 0.15), pale = mix(wash, paper, 0.45);
      const wave = (k) => { const ph = [Rh() * 6.28, Rh() * 6.28, Rh() * 6.28, Rh() * 6.28], f = [2 + k % 3, 5 + k % 4, 13 + k % 5, 37 + k % 7];
        return (x) => (0.45 * Math.sin(f[0] * 6.2832 * x / TW + ph[0]) + 0.3 * Math.sin(f[1] * 6.2832 * x / TW + ph[1]) + 0.17 * Math.sin(f[2] * 6.2832 * x / TW + ph[2]) + 0.08 * Math.sin(f[3] * 6.2832 * x / TW + ph[3])); };
      const tier = (yb, amp, a, col) => { const wv = wave(Math.round(yb)); g.beginPath(); g.moveTo(0, h + ext);
        for (let x = 0; x <= TW; x += 6) g.lineTo(x, yb + amp * wv(x)); g.lineTo(TW, h + ext); g.closePath(); g.fillStyle = css(col, a); g.fill(); };
      tier(h * 0.81, h * 0.045, 0.16, wash); tier(h * 0.86, h * 0.035, 0.28, wash); tier(h * 0.91, h * 0.022, 0.5, wash); tier(h * 0.955, h * 0.01, 1, wash);
      /* a smear is printed like the far rows: a string of flattened scalloped bulges, fat in the middle and thinning to
         ragged ends, some riding a little higher, with a paler lip on top where the light catches it */
      const smear = (x, y, L, t, col, a, lip) => { const m = Math.max(4, Math.round(L / (t * 1.6))), Bs = [];
        for (let k = 0; k < m; k++) { const u = (k + 0.5) / m, env = Math.pow(Math.sin(Math.PI * u), 0.75), up = Rh() < 0.3;
          Bs.push({ x: x + u * L + (Rh() - 0.5) * t, y: y + (Rh() - 0.5) * t * 0.5 - (up ? t * 0.55 * env : 0), r: t * (0.55 + 0.75 * env) * (0.75 + Rh() * 0.5) * (up ? 0.8 : 1),
            f: 0.32 + Rh() * 0.16, ph: Rh() * 6.28, ph2: Rh() * 6.28 }); }
        for (const o of [-TW, 0, TW]) { if (x + o + L + t * 2 < 0 || x + o - t * 2 > TW) continue;
          g.fillStyle = css(col, a); for (const b of Bs) { path(b, o, 0); g.fill(); }
          if (lip) { g.fillStyle = css(lip, a * 0.7); for (const b of Bs) if (b.r > t * 0.8) { path({ ...b, r: b.r * 0.6, f: b.f * 0.8 }, o, -b.r * b.f * 0.45); g.fill(); } } } };
      for (let k = 0; k < 17; k++) smear(Rh() * TW, h * (0.9 + Rh() * 0.14), TW * (0.05 + Rh() * 0.12), 5 + Rh() * 6, dark, 0.28 + Rh() * 0.22, k % 3 ? null : pale);
      for (let k = 0; k < 5; k++) smear(Rh() * TW, h * (0.88 + Rh() * 0.12), TW * (0.05 + Rh() * 0.09), 4 + Rh() * 5, pale, 0.3 + Rh() * 0.2);
    };   // laid over the low rows, so they sink into it
    for (const b of B) for (const o of [-TW, 0, TW]) { if (b.x + o + b.r * 1.3 < 0 || b.x + o - b.r * 1.3 > TW) continue;
      /* the shade is planned per mass, not per bulge: the side turned away from the sun is grey from the base up to high in
         the form, the sunward side and the crowns stay cream. Each bulge then gets a grey island the size of its shade,
         pushed away from the light, so lit bulges show a sliver and shaded ones are grey but for a cream lip */
      const sh = near ? clamp(0.7 + 0.35 * b.v + 0.08 * (b.j - 0.5)) : deck ? (b.L === 'band' ? clamp(0.75 + 0.1 * (b.j - 0.5)) : clamp(0.42 + 0.85 * b.v - 0.15 * b.u * LX + 0.08 * (b.j - 0.5) - 0.2 * b.top * b.top)) : clamp(0.55 - 0.8 * (b.u * LX + b.v * LY) + 0.2 * (b.j - 0.5) - 0.2 * b.top * b.top);
      /* depth from the height in the frame: high = near (big, more inks: a pale grey, a mid grey, a deep grey, cream and
         blush); low on the horizon = far (small, one darker grey, the cream dulled, fewer veins), melting into the haze */
      const zf = clamp(((OY + b.y) / H - 0.34) / 0.3), hzf = 0.55 * Math.pow(zf, 1.8);
      const T = (col) => css(mix(col, HAZE, hzf));
      const far = mix(g1, g2, 0.65); let capC = mix(mix(paper, blush, 0.25 + 0.65 * smooth(clamp((sh - 0.3) / 0.4))), mix(far, paper, 0.4), zf * 0.85);
      const gNear = sh < 0.6 ? g1 : mix(g1, g2, 0.55);
      /* low clouds take their shade from the sky behind them (less grey, more of the air's own blue), the further the more;
         the hanging clouds vary their grey between the cool one and a warmer taupe, lobe by lobe */
      const skyAt = mix(sky[1], sky[2], clamp(((OY + b.y) / H - 0.25) / 0.4));
      let gCol = mix(gNear, top ? far : mix(far, skyAt, 0.35), smooth(zf * 1.4));
      if (!top) gCol = mix(gCol, skyAt, 0.15 + 0.25 * zf);
      if (!top && OC) gCol = mix(gCol, mix(g2, [150, 138, 132], 0.3), 0.6 * (1 - BR) * (1 - zf));   // mock 7: under a dull pack the tower and the upper rows keep a deep warm grey base; the far rows stay pale
      else if (b.j < 0.45) gCol = mix(gCol, [204, 186, 176], 0.3 + 0.25 * b.j);
      /* the lighter shades in the hanging clouds are a warm off-white, not grey: only the deep shade is grey */
      if (top && !deck && sh < 0.55) gCol = mix(gCol, mix(paper, [228, 214, 204], 0.65), 0.55 - sh * 0.6);
      /* the pack: no cream and no blush (the sun is behind it); a pale warm grey where the light seeps through the thinner
         tops of the lobes, a deeper warm grey under each lobe; lower down (further off) both take the sky's colour */
      let dCap = null; if (deck) { const dk = near ? 0 : clamp((OY + b.y) / H / 0.45), sA = mix(sky[1], sky[2], dk);
        dCap = mix(mix(mix(mix(g1, paper, 0.6), [236, 226, 218], 0.1), sA, 0.08 + 0.25 * dk), mix(paper, sA, 0.15 * dk), BR * 0.85);
        gCol = mix(mix(mix(mix(g1, g2, 0.65 + 0.25 * (1 - dk) + 0.15 * (b.j - 0.5)), [176, 162, 156], 0.25), sA, 0.08 + 0.35 * dk), mix(mix(g1, [212, 200, 190], 0.5), sA, 0.2 * dk), BR * 0.8);
        if (near) { gCol = mix(gCol, g2, 0.35 + 0.15 * (1 - BR)); dCap = mix(dCap, gCol, 0.25); } }   // the nearest cloud: its underside is the deepest grey in the sky
      /* the lone cloud: each bulge is laid translucent, so where they overlap the cloud builds up to an opaque white and
         where a single thin bulge lies (the rim, the base) the sky shows through. The thick body is whitest; the shade is a
         pale warm grey touched with the sky's blue, never a dark base */
      const solo = b.L === 'solo', dd = Math.hypot(b.u, b.v), yy = solo ? clamp((b.y - this._soloY[0]) / (this._soloY[1] - this._soloY[0])) : 0, soloA = solo ? clamp(0.97 - 0.55 * Math.pow(yy, 1.6) - 0.3 * Math.pow(clamp(Math.abs(b.u)), 3)) : 1;   // the crowns are the thickest part, the base and the far ends thin
      if (solo) { gCol = mix(mix(paper, g1, 0.7), sky[1], 0.2); capC = mix(paper, [255, 250, 244], 0.5); }
      g.globalAlpha = soloA;
      g.save(); path(b, o, 0); g.clip();
      g.fillStyle = T(deck ? dCap : capC); g.fill();
      /* the hanging clouds, shaded as Hasui does: every lobe carries its shadow on its underside, so a grey band lies under
         each shelf where the lobes above overhang the ones below, and the base of the cloud is grey; on the side away from
         the sun the grey fills the lobes up to the outline with only a lip of light left; the crowns toward the sun stay
         cream with a small pocket. The shadow falls down and away from the light, not straight away from it */
      const hs = top, DXs = hs ? -LX * (deck ? 0.3 : 0.55) : -LX, DYs = hs ? 0.85 : -LY, DLs = hs ? Math.hypot(DXs, DYs) : 1;
      /* no speckle: in the hanging clouds a small lobe is one ink, grey in the shadow and cream in the light, and the shade of
         the bigger ones follows the mass more firmly, so the grey gathers into connected planes instead of spots */
      const shs = hs ? smooth((sh - 0.15) / 0.65) : sh;
      if (solo) { const U = (b.x - this._soloY[2]) / this._soloY[3], shS = clamp(0.12 + 0.6 * yy - 0.45 * U * Math.sign(LX) + 0.1 * (b.j - 0.5));
        /* the lone cloud's shade is planned for the whole cloud: the lower half and the side away from the sun take a pale
           shadow, the crowns toward the sun stay white; each bulge there gets an island pushed down and away from the light */
        if (shS > 0.4) { const gr = b.r * (0.35 + 0.55 * smooth((shS - 0.4) / 0.45)), push = (b.r - gr) * 0.85 + b.r * 0.1;
          path({ ...b, r: gr }, o - Math.sign(LX) * push * 0.5, push * 0.85 * b.f); g.fillStyle = T(gCol); g.fill(); } }
      else if (deck && b.L !== 'band') { if (b.r < 15 || sh > 0.85) { if (sh > 0.62) { g.fillStyle = T(gCol); g.fill(); } }   // mock 4: a small lobe is one ink; no islands in it
        else if (sh > 0.4) { const gr = b.r * (0.55 + 0.5 * smooth((sh - 0.4) / 0.45)), push = (b.r - gr) * 0.9 + b.r * 0.15; path({ ...b, r: gr }, o, push * b.f); g.fillStyle = T(gCol); g.fill(); } }
      else if (hs && b.r < 9) { if (shs > 0.5) { g.fillStyle = T(gCol); g.fill(); } }
      else if (hs || sh > 0.22 + zf * 0.2) { const gr = b.r * (hs ? 0.4 + 0.62 * shs : 0.32 + 0.7 * sh), push = (b.r - gr) * 0.85 + b.r * 0.1;
        const gb = { ...b, r: gr }; path(gb, o + DXs / DLs * push, DYs / DLs * push * b.f);
        g.fillStyle = T(gCol); g.fill(); g.strokeStyle = T(mix(paper, capC, zf)); g.globalAlpha = soloA * (1 - zf * 0.75) * (gr > 9 ? 0.8 : 0); g.lineWidth = 1.2 - zf * 0.7; g.stroke(); g.globalAlpha = soloA; }
      g.restore(); g.globalAlpha = 1; }
    /* the key-block line: one pen rim around the outline the bulges make together (not around each bulge), in a darker
       tone of the cloud's own grey, as on the hill crests. The sheet is grown by the line's width in every direction, the
       grown copy is inked and laid behind the clouds, so only the rim outside the silhouette shows. Low on the horizon
       (far away) the line grows fainter and takes the haze colour */
    { const rim = document.createElement('canvas'); rim.width = TW; rim.height = c.height; const q = rim.getContext('2d'), rw = top ? 0.9 : 0.75;
      for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2, dx = Math.cos(a) * rw, dy = Math.sin(a) * rw;
        for (const o of [-TW, 0, TW]) q.drawImage(c, dx + o, dy); }
      /* the grown copy keeps the colour of the cloud's edge next to it (cream along a lit top, grey along a shaded base);
         it is only darkened a little, less so low on the horizon */
      q.globalCompositeOperation = 'source-atop'; const y0 = H * 0.34 - OY + pad, y1 = H * 0.64 - OY + pad;
      const gr = q.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, css(INK, 0.3)); gr.addColorStop(1, css(INK, 0.12));
      q.fillStyle = gr; q.fillRect(0, 0, TW, rim.height);
      g.globalCompositeOperation = 'destination-over'; g.drawImage(rim, 0, -pad); g.globalCompositeOperation = 'source-over'; }
    g.globalCompositeOperation = 'source-atop'; g.fillStyle = g.createPattern(this._grain(), 'repeat'); g.fillRect(0, -pad, TW, c.height);
    if (far) haze();
    const OYs = top ? (near ? -H * 0.06 : deck ? -H * 0.03 : H * 0.02) : H * 0.66 - h - pad;
    /* dusk and night: the screens sink with the light, as the sprite clouds do. In the dusk they dim; at night they become
       a little lighter than the sky behind them (the clouds over the Dutch towns), so they read as dark shapes, not as
       white paper on a night sky. Baked into the sheet (it is rebuilt with every degree of sun) */
    { const e = this.V.e, nt = smooth((-e - 3) / 5), dim = 0.55 + 0.45 * clamp((e + 6) / 6), at = this._skyAt;
      g.globalCompositeOperation = 'source-atop';
      if (dim < 0.999) { g.fillStyle = css([34, 36, 48], (1 - dim) * 0.75); g.fillRect(0, -pad, TW, c.height); }
      if (nt > 0.01 && at) { const gr = g.createLinearGradient(0, -pad, 0, c.height - pad);
        for (let k = 0; k <= 4; k++) { const yy = OYs + (c.height * k) / 4; gr.addColorStop(k / 4, css(mix(at(clamp(yy / H, 0, 0.8)), [96, 102, 120], 0.3), nt * 0.88)); }
        g.fillStyle = gr; g.fillRect(0, -pad, TW, c.height); }
      g.globalCompositeOperation = 'source-over'; }
    return { c, h, oy: OYs, off: top ? 0 : W * 0.37 };
  }
  _moonXY() { const { W, H } = this, m = this._moonNow; return { x: W * (0.55 + 0.4 * clamp((m.az - 90) / 180)), y: H * 0.64 - clamp(m.alt / 55) * H * 0.5 }; }
  _useScr() { const S = this.S || {}, b = this.D && this.D.base;
    if (SCHERM_ON) return true; if (SCHERM_OFF) return false;
    return !S.type && !S.storm && !(S.fog > 0.3) && !((S.sluier || 0) > 0.3) && !(b != null && b > 2500); }
  _drawScreens(dt, speed) {
    const { X, W, S } = this, key = [S.cloud, Math.round(this._sunNow.alt), this._vGen].join('|');
    if (this._scrKey !== key) { this._scrKey = key; const o = this._scr; this._scr = { top: this._screen('top'), far: this._screen('far'), hor: this._screen('hor'), deck: clamp(S.cloud ?? 0.5) >= 0.8 ? this._screen('deck') : null, near: clamp(S.cloud ?? 0.5) >= 0.8 ? this._screen('near') : null }; if (o) for (const k in o) if (o[k] && this._scr[k]) this._scr[k].off = o[k].off; }
    /* parallax: the hanging screen overhead is nearest and slides fastest; the horizon screen in two halves, its upper rows
       (with the tower) at middle speed, its lowest rows and the haze slowest, almost still */
    /* grauw: under a thick dull pack (little light through it) a grey veil hangs over the sky behind the screens (only the open
       sky is filtered, the clouds lie in front of it). It thins toward the horizon, where the light under the pack is brightest.
       The land is laid over it afterwards, so it only greys the sky */
    if (clamp(S.cloud ?? 0.5) >= 0.8) { const dull = 1 - clamp(((S.clearness ?? 0.3) - 0.2) / 0.4); if (dull > 0.02) { const H = this.H, gr = X.createLinearGradient(0, 0, 0, H * 0.66);
      gr.addColorStop(0, css([150, 142, 138], 0.3 * dull)); gr.addColorStop(0.6, css([164, 158, 154], 0.2 * dull)); gr.addColorStop(1, css([182, 178, 174], 0.08 * dull));
      X.fillStyle = gr; X.fillRect(0, 0, W, H * 0.66); } }
    /* licht: a thin bright summer pack fills the air with a milky white glow; a white veil, densest low over the horizon
       where the light under the pack is brightest, softer overhead */
    if (clamp(S.cloud ?? 0.5) >= 0.8) { const lit = clamp(((S.clearness ?? 0.3) - 0.2) / 0.4); if (lit > 0.02) { const H = this.H, gw = X.createLinearGradient(0, 0, 0, H * 0.66);
      gw.addColorStop(0, css([252, 248, 242], 0.14 * lit)); gw.addColorStop(0.6, css([252, 248, 240], 0.22 * lit)); gw.addColorStop(1, css([254, 250, 242], 0.32 * lit));
      X.fillStyle = gw; X.fillRect(0, 0, W, H * 0.66); } }
    const drawn = [];
    /* drawn back to front: the hanging screen overhead is nearest, so it lies in front */ for (const [k, v] of [['deck', 0.3], ['far', 0.08], ['hor', 0.2], ['top', 0.5], ['near', 0.9]]) { const sc = this._scr[k]; if (!sc) continue; const TW = sc.c.width;
      sc.off = (sc.off + (S.side || 1) * speed * v * dt) % TW; const x = -(((sc.off % TW) + TW) % TW);
      X.drawImage(sc.c, x, sc.oy); X.drawImage(sc.c, x + TW, sc.oy); drawn.push([sc.c, x, sc.oy, TW]); }
    /* a cloud before a bright sun: where the sunlight strikes it, it takes a warm glow in the sun's own colour, strongest
       right over the disc and fading out a few sun radii away. Only the clouds are lit (the sky is not), and only when the
       sun shines strongly enough: on a hazy or dull day there is no glow */
    const sd = this._sunDraw; if (sd && sd.k > 0.03) { const R = Math.ceil(sd.r * 3.4), D = 2 * R;
      if (!this._glowM || this._glowM.width !== D) { this._glowM = document.createElement('canvas'); this._glowG = document.createElement('canvas'); this._glowM.width = this._glowM.height = this._glowG.width = this._glowG.height = D; }
      const m = this._glowM.getContext('2d'), q = this._glowG.getContext('2d'), ox = sd.x - R, oy = sd.y - R;
      m.clearRect(0, 0, D, D); for (const [c, x, y, TW] of drawn) { m.drawImage(c, x - ox, y - oy); m.drawImage(c, x + TW - ox, y - oy); }
      q.globalCompositeOperation = 'source-over'; q.clearRect(0, 0, D, D);
      const gl = mix(sd.col, [255, 240, 214], 0.5), gg = q.createRadialGradient(R, R, sd.r * 0.5, R, R, R);
      gg.addColorStop(0, css(gl, 0.5 * sd.k)); gg.addColorStop(0.3, css(gl, 0.28 * sd.k)); gg.addColorStop(0.65, css(gl, 0.08 * sd.k)); gg.addColorStop(1, css(gl, 0));
      q.fillStyle = gg; q.fillRect(0, 0, D, D); q.globalCompositeOperation = 'destination-in'; q.drawImage(this._glowM, 0, 0);
      X.drawImage(this._glowG, ox, oy); }
  }
  /* run the cloud work for a few milliseconds per frame */
  _work(budget = 8) {
    const t0 = performance.now(), J = this._jobs;
    for (const k of ['build', 'colour', 'reform']) while (J[k] && performance.now() - t0 < budget) { if (J[k].next().done) J[k] = null; }
  }
  finishClouds() { while (this._jobs.build || this._jobs.colour || this._jobs.reform) this._work(1e9); }   // for tests: everything at once
  /* each cloud drifts with the wind, the lower ones (further away) slower; one that leaves the sky comes back on the other
     side in a new form (mirrored until that is ready), so it doesn't return as the same cloud. Where it passes behind the text it grows quieter, and a cloud in
     front of a sunny sun glows warm and lets a little light through */
  _drawClouds(dt, speed) {
    if (this._useScr()) return this._drawScreens(dt, speed);
    const { X, W, S } = this, now = performance.now(), sun = this._sunPos(), SH = Math.max(S.shine || 0, (this._veil || 0) * 0.9);   // a veiled sun still lights the clouds near it
    for (const list of [this.cloudsOld, this.clouds]) for (const cl of list) {
      cl.off += S.side * speed * 0.3 * cl.d * dt;
      const left = cl.x0 + cl.off;
      const back = (S.side > 0 && left > W + 8) || (S.side < 0 && left + cl.w < -8);
      if (back) { cl.off -= S.side * (W + cl.w + 16); cl.flip = !cl.flip; if (list === this.clouds) this._reform(cl); }
    }
    this.cloudsOld = this.cloudsOld.filter((c) => now - c.fadeOut < c.fadeDur);
    for (const list of [this.cloudsOld, this.clouds]) for (const cl of list) {
      const left = cl.x0 + cl.off, top = cl.y0, a = cl.fadeOut ? 1 - smooth((now - cl.fadeOut) / cl.fadeDur) : smooth((now - cl.fadeIn) / cl.fadeDur);
      if (a <= 0.003 || left > W || left + cl.w < 0) continue;
      const fk = cl.c0 ? smooth((now - cl.cfT) / 6000) : 1; if (fk >= 1) cl.c0 = null;
      const fade = left < W * 0.62, near = SH > 0.02 && sun.x + sun.r * 2.4 > left && sun.x - sun.r * 2.4 < left + cl.w && sun.y + sun.r * 2.4 > top && sun.y - sun.r * 2.4 < top + cl.h;
      let img = cl.c;
      if (fade || near || cl.c0 || cl.flip) {
        const key = [Math.round(left / 3), cl.flip, cl.gen, near ? `${Math.round(sun.x)},${Math.round(sun.y)},${SH.toFixed(2)}` : ''].join('|');
        if (cl.c0 || key !== cl.vkey) {
          cl.vkey = key; const v = cl.view || (cl.view = document.createElement('canvas')); if (v.width !== cl.w || v.height !== cl.h) { v.width = cl.w; v.height = cl.h; }
          const g = v.getContext('2d'); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, cl.w, cl.h);
          g.save(); if (cl.flip) { g.translate(cl.w, 0); g.scale(-1, 1); }
          if (cl.c0) { g.globalAlpha = 1 - fk; g.drawImage(cl.c0, 0, 0); g.globalAlpha = fk; g.globalCompositeOperation = 'lighter'; }
          g.drawImage(cl.c, 0, 0); g.restore(); g.globalAlpha = 1;
          if (fade) {                                                    // quieter behind the text: 35% at the left, full from 62% of the width
            g.globalCompositeOperation = 'destination-in'; const gr = g.createLinearGradient(-left, 0, W - left, 0);
            gr.addColorStop(0, 'rgba(0,0,0,0.35)'); for (let k = 0; k <= 8; k++) gr.addColorStop(0.18 + 0.44 * k / 8, `rgba(0,0,0,${(0.35 + 0.65 * smooth(k / 8)).toFixed(3)})`); gr.addColorStop(1, '#000');
            g.fillStyle = gr; g.fillRect(0, 0, cl.w, cl.h);
          }
          if (near) {                                                    // the sun shines through: warm within 2.4 sun radii, a little translucent close to it
            const cx = sun.x - left, cy = sun.y - top, r = sun.r;
            g.globalCompositeOperation = 'source-atop'; const gg = g.createRadialGradient(cx, cy, 0, cx, cy, r * 2.4);
            for (let k = 0; k <= 6; k++) { const ds = 2.4 * k / 6; gg.addColorStop(k / 6, css(CLD.GLOW, 0.6 * SH * sm(2.4, 0.7, ds))); }
            g.fillStyle = gg; g.fillRect(0, 0, cl.w, cl.h);
            g.globalCompositeOperation = 'destination-out'; const g2 = g.createRadialGradient(cx, cy, 0, cx, cy, r * 1.3);
            for (let k = 0; k <= 4; k++) { const ds = 1.3 * k / 4; g2.addColorStop(k / 4, `rgba(0,0,0,${(0.2 * SH * sm(1.3, 0.5, ds)).toFixed(3)})`); }
            g.fillStyle = g2; g.fillRect(0, 0, cl.w, cl.h); g.globalCompositeOperation = 'source-over';
          }
        }
        img = cl.view;
      }
      X.globalAlpha = a; X.drawImage(img, left, top, cl.w, cl.h); X.globalAlpha = 1;
    }
  }
  /* an overcast deck, painted into the sky layer: dark ink at the top and wavy strata (low or raining), or a light grey deck
     with paler strata (high base); a milky veil of high cloud on a sluier day. They sink into the night with the land */
  _paintDeck(s) {
    const { W, H, V } = this, P = this._plan || {}, lk = 0.3 + 0.7 * clamp((V.e + 5) / 9);
    const rgba = (c, a) => css(c.map((v) => v * lk), a);
    const top = (c, a, depth) => { const g = s.createLinearGradient(0, 0, 0, H * depth); g.addColorStop(0, rgba(c, a)); g.addColorStop(1, rgba(c, 0)); s.fillStyle = g; s.fillRect(0, 0, W, H * depth); };
    const strata = (yf, hf, a, c) => { const y = H * yf, h = H * hf; s.fillStyle = rgba(c, a); s.beginPath(); s.moveTo(-10, y - h / 2);
      for (let px = -10; px <= W + 10; px += 12) s.lineTo(px, y - h / 2 + Math.sin(px * 0.013 + y) * h * 0.12);
      for (let px = W + 10; px >= -10; px -= 12) s.lineTo(px, y + h / 2 + Math.sin(px * 0.021 + y * 2) * h * 0.25 + Math.sin(px * 0.007) * h * 0.2); s.closePath(); s.fill(); };
    if (P.oc === 'laag') { const c = [120, 126, 136]; top([92, 98, 110], 0.45, 0.42); strata(0.1, 0.06, 0.28, c); strata(0.22, 0.05, 0.22, c); strata(0.33, 0.04, 0.16, c); }
    if (P.oc === 'hoog') { const c = [228, 228, 224]; top([150, 156, 166], 0.35, 0.35); strata(0.13, 0.07, 0.32, c); strata(0.27, 0.05, 0.25, c); }
    if (P.milk > 0) { const a = 0.24 * P.milk, g = s.createLinearGradient(0, 0, 0, H * 0.62); g.addColorStop(0, rgba([232, 236, 238], a)); g.addColorStop(0.75, rgba([240, 238, 232], a * 0.5)); g.addColorStop(1, rgba([240, 238, 232], 0)); s.fillStyle = g; s.fillRect(0, 0, W, H * 0.62); }
  }

  /* ------------------------------------------------ precipitation and lightning */
  _drawPrecip(t, speed) {
    const { X, W, H, S, V } = this; if (!S.type) return;
    const k = S.intensity, slant = S.side * Math.min(0.5, 0.06 + (S.wind / 24) * (speed / (4 + S.wind * 5.5)));
    if (S.type === 'rain' || S.type === 'drizzle' || S.type === 'sleet') {
      const fine = S.type === 'drizzle';
      if (!this.drops.length) { const R = rng(3); this.drops = Array.from({ length: Math.round((fine ? 260 : 90 + 200 * k) * (S.type === 'sleet' ? 0.5 : 1)) }, () => ({ x: R() * 1.6 - 0.3, y: R(), l: fine ? 0.02 + R() * 0.02 : 0.07 + R() * 0.12, v: fine ? 0.35 + R() * 0.2 : 0.9 + R() * 0.5, far: R() < 0.55 })); }
      const c = mix(V.sky[2], PAPER, 0.5); X.lineCap = 'round';
      for (const d of this.drops) {
        const y = ((d.y + t * d.v) % 1.25) - 0.2, x = d.x + y * slant;
        X.strokeStyle = css(c, fine ? (d.far ? 0.3 : 0.55) : d.far ? 0.18 : 0.4); X.lineWidth = fine ? 1 : d.far ? 0.8 : 1.2;
        X.beginPath(); X.moveTo(x * W, y * H); X.lineTo((x + d.l * slant) * W, (y + d.l) * H); X.stroke();
      }
    }
    if (S.type === 'snow' || S.type === 'sleet' || S.type === 'hail') {
      const hail = S.type === 'hail';
      if (!this.flakes.length) { const R = rng(5); this.flakes = Array.from({ length: Math.round((hail ? 120 : 60 + 110 * k) * (S.type === 'sleet' ? 0.5 : 1)) }, () => ({ x: R() * 1.6 - 0.3, y: R(), r: hail ? 1.3 + R() * 1.4 : 1 + R() * 2.4, v: hail ? 0.9 + R() * 0.5 : 0.03 + R() * 0.045, p: R() * 6 })); }
      X.fillStyle = hail ? '#f2f4f5' : '#f6f3ec';
      for (const f of this.flakes) {
        const y = ((f.y + t * f.v) % 1.05) - 0.03;
        const x = ((((f.x + (hail ? y * slant : t * S.side * S.wind * 0.0035) + (hail ? 0 : Math.sin(t * 0.6 + f.p) * 0.012)) % 1.6) + 1.6) % 1.6) - 0.3;
        if (hail) { X.globalAlpha = 0.85; X.beginPath(); X.ellipse(x * W, y * H, f.r * 0.8, f.r * 2.2, Math.atan2(-slant, 1), 0, 7); X.fill(); continue; }
        X.globalAlpha = 0.5 + f.r / 7; X.beginPath(); X.arc(x * W, y * H, f.r, 0, 7); X.fill();
      }
      X.globalAlpha = 1;
    }
  }
  _drawLightning(t, dt) {
    const { X, W, H, S } = this; if (!S.storm) return;
    if (t > this.nextBolt) { this.nextBolt = t + 6 + Math.random() * 9; this.flash = 1; this.bolt = []; let x = W * (0.55 + Math.random() * 0.35), y = 0; while (y < H * 0.6) { this.bolt.push([x, y]); x += (Math.random() - 0.5) * 55; y += 24 + Math.random() * 34; } }
    if (this.flash <= 0) return;
    X.fillStyle = `rgba(226,195,137,${this.flash * 0.18})`; X.fillRect(0, 0, W, H);
    if (this.bolt && this.flash > 0.5) { X.strokeStyle = `rgba(242,216,160,${this.flash})`; X.lineWidth = 2; X.lineJoin = 'round'; X.beginPath(); this.bolt.forEach(([x, y], i) => (i ? X.lineTo(x, y) : X.moveTo(x, y))); X.stroke(); }
    this.flash -= dt * 2.2;
  }

  /* ------------------------------------------------ text */
  _text() {
    const now = this._now(), d = new Date(now), S = this.S, D = this.D;
    this.$('.clock').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    this.$('.date').textContent = `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
    const show = this.hasData && D && D.temp !== null;
    this.$('.wx').hidden = !show;
    if (show) {
      this.$('.temp').textContent = `${fmt1(D.temp)}°`;
      this.$('.cond').textContent = S.cond;
      const code = this.$('.code'); code.hidden = !S.code;
      if (S.code) { code.textContent = `Code ${S.code}`; code.style.background = CODE_COLOR[S.code]; }
      this.$('.nt').textContent = S.note;
    }
    this._align();
    if (this.cfg.debug) {
      const dbg = this.$('.debug'); dbg.hidden = false;
      const ids = this.ids || {};
      dbg.textContent = `v${VERSION}  ${this.status || ''}\n` + Object.keys(FIELDS).concat(['rainNow', 'weather']).map((k) => `${k}: ${ids[k] || '—'}${D && D[k] != null && typeof D[k] !== 'object' ? ' = ' + D[k] : ''}`).join('\n') + (D ? `\nrain ${D.rain} mm/h · cond ${D.cond}` : '');
    }
  }

  /* line up the ink, not the letter boxes: every glyph has its own side bearing ("1" starts further right than "2"),
     so each big line is shifted by the measured distance from its box edge to its first ink */
  _align() {
    const c = this._mc || (this._mc = document.createElement('canvas').getContext('2d'));
    if (!this._fontHook && document.fonts) { this._fontHook = 1; document.fonts.addEventListener('loadingdone', () => { this._fontGen = (this._fontGen || 0) + 1; this._align(); }); }
    for (const sel of ['.clock', '.date', '.temp']) {
      const el = this.$(sel), ch = (el.textContent || '')[0];
      if (!ch || el.offsetParent === null) continue;
      const cs = getComputedStyle(el), font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, key = font + ch + (this._fontGen || 0);
      if (el._alignKey === key) continue;
      c.font = font;
      el.style.marginLeft = `${c.measureText(ch).actualBoundingBoxLeft.toFixed(1)}px`;
      el._alignKey = key;
    }
    this._alignWx(c);
  }
  /* the weather row as one typeset block: the cap tops of the condition line up with the top of the temperature's digits,
     the baseline of the note with their baseline, and the thin rule runs exactly between those two lines */
  _alignWx(c) {
    const wx = this.$('.wx'); if (wx.hidden || wx.offsetParent === null) return;
    const temp = this.$('.temp'), blk = this.$('.cond').parentElement, cond = this.$('.cond'), nt = this.$('.nt'), note = this.$('.note'), rule = this.$('.rule');
    const key = [temp.textContent, cond.textContent, nt.textContent, this.$('.code').hidden, innerWidth, innerHeight, this._fontGen || 0].join('|');
    if (wx._key === key) return;
    wx._key = key;
    blk.style.marginTop = note.style.marginTop = rule.style.marginTop = rule.style.height = ''; wx.classList.remove('set');
    const met = (el, sample) => {        // baseline (from the element's top) and ink ascent of sample, for a single line
      const cs = getComputedStyle(el); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const m = c.measureText(sample), fa = m.fontBoundingBoxAscent, fd = m.fontBoundingBoxDescent;
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
      return { base: (lh - fa - fd) / 2 + fa, asc: m.actualBoundingBoxAscent };
    };
    const top0 = wx.getBoundingClientRect().top;
    const tm = met(temp, temp.textContent.replace(/[^0-9]/g, '') || '0'), tBase = temp.getBoundingClientRect().top - top0 + tm.base, tTop = tBase - tm.asc;
    const cm = met(cond, 'H'), shift = tTop - (cm.base - cm.asc);
    blk.style.marginTop = `${shift.toFixed(1)}px`;
    const nm = met(nt, 'x'), nBase = nt.getBoundingClientRect().top - top0 + nm.base;
    const mt = parseFloat(getComputedStyle(note).marginTop) || 0, fix = Math.max(-mt, tBase - nBase);
    if (!this.$('.code').hidden || Math.abs(tBase - nBase) > tm.asc * 0.6) { blk.style.marginTop = `${shift.toFixed(1)}px`; }
    else note.style.marginTop = `${(mt + fix).toFixed(1)}px`;
    wx.classList.add('set');
    rule.style.marginTop = `${tTop.toFixed(1)}px`; rule.style.height = `${(tBase - tTop).toFixed(1)}px`;
  }

  /* ------------------------------------------------ loop */
  _frame(now) {
    if (!this._raf) return;
    this._raf = requestAnimationFrame((t) => this._frame(t));
    const fps = this.cfg.fps || 30;
    if (this._prev && now - this._prev < 1000 / fps - 2) return;
    const dt = Math.min(0.1, (now - (this._last || now)) / 1000); this._last = this._prev = now;
    if (!this.BG) return;
    const t = now / 1000, speed = this._speed(t, dt), { X, W, H, BG } = this;
    /* a repaint (every 2 minutes, or when the weather changes) fades in over a few seconds, so the sky moves on unnoticed */
    const B0 = this._BG0, fk = B0 ? smooth((performance.now() - this._fadeT) / 6000) : 1; if (fk >= 1) this._BG0 = null;
    const lay = (pick) => { if (fk < 1) { X.drawImage(pick(B0), 0, 0, W, H); X.globalAlpha = fk; } X.drawImage(pick(BG), 0, 0, W, H); X.globalAlpha = 1; };
    lay((b) => b.c);
    this._drawStars(t); this._drawMoon(); this._drawSun(); this._drawClouds(dt, speed);
    lay((b) => b.ridges[0]); this._drawBands(1, dt, speed);
    lay((b) => b.ridges[1]); this._drawBands(2, dt, speed);
    lay((b) => b.ridges[2]); this._drawBands(3, dt, speed);
    this._drawDrift(t, dt, speed); this._windStrokes(t, dt, speed);
    this._drawPrecip(t, speed); this._drawLightning(t, dt);
    X.fillStyle = BG.wash; X.fillRect(0, 0, W * 0.72, H * 0.8);
    this._work();
  }
}
customElements.get('echo-screensaver') || customElements.define('echo-screensaver', EchoScreensaver);

/* ---------------------------------------------------------------- Lovelace card (Home Assistant-dashboard mode) */
class EchoScreensaverCard extends HTMLElement {
  setConfig(c) { this._c = c || {}; if (this._el) this._el.cfg = this._c; }
  set hass(h) {
    if (!this._el) { this._el = document.createElement('echo-screensaver'); this._el.cfg = this._c || {}; this._el.style.height = '100vh'; this.appendChild(this._el); }
    if (h.states === this._states) return;
    this._states = h.states;
    this._el.setStates(h.states, { lat: h.config.latitude, lon: h.config.longitude });
    this._el._ready();
    if (!this._seeded && this._el.ids) { this._seeded = true; this._el.seedSnow((m) => h.callWS(m)); }
  }
  getCardSize() { return 12; }
}
customElements.get('echo-screensaver-card') || customElements.define('echo-screensaver-card', EchoScreensaverCard);

/* ---------------------------------------------------------------- web page mode: a small Home Assistant websocket client */
async function token(base, q) {
  if (q.get('token')) return { access: q.get('token') };
  let t = null; try { t = JSON.parse(localStorage.getItem('hassTokens') || 'null'); } catch (e) { /* storage blocked */ }
  if (!t || !t.access_token) return null;
  if (t.expires && t.expires > Date.now() + 60000) return { access: t.access_token };
  if (!t.refresh_token) return { access: t.access_token };
  const r = await fetch(`${base}/auth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', client_id: t.clientId || `${base}/`, refresh_token: t.refresh_token }) });
  if (!r.ok) return null;
  const j = await r.json();
  Object.assign(t, { access_token: j.access_token, expires_in: j.expires_in, expires: Date.now() + j.expires_in * 1000 });
  try { localStorage.setItem('hassTokens', JSON.stringify(t)); } catch (e) { /* fine */ }
  return { access: j.access_token };
}
function connect(el, q) {
  const base = location.origin, wsUrl = base.replace(/^http/, 'ws') + '/api/websocket';
  let id = 0, ws, wait = 2000;
  const pending = new Map(), states = {};
  let known = !!(el.ids && el.geo && watched(el.ids).length > 3);
  const send = (msg) => new Promise((res, rej) => { msg.id = ++id; pending.set(id, { res, rej }); ws.send(JSON.stringify(msg)); });
  const open = async () => {
    let tk; try { tk = await token(base, q); } catch (e) { tk = null; }
    if (!tk) { el.status = 'geen sessie: open het dashboard één keer, of geef ?token= mee'; el._text(); return setTimeout(open, 60000); }
    ws = new WebSocket(wsUrl);
    ws.onmessage = async (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: tk.access }));
      else if (m.type === 'auth_invalid') { el.status = 'inloggen mislukt'; el._text(); ws.close(); }
      else if (m.type === 'auth_ok') {
        wait = 2000; el.status = 'verbonden';
        /* known sensors: subscribe at once (the first event carries their states); otherwise read everything once to find them */
        if (!known) {
          const conf = await send({ type: 'get_config' });
          const all = await send({ type: 'get_states' });
          all.forEach((s) => (states[s.entity_id] = s));
          el.ids = discover(states, el.cfg);
          el.setStates(states, { lat: conf.latitude, lon: conf.longitude });
          const ids = watched(el.ids);
          for (const k of Object.keys(states)) if (!ids.includes(k)) delete states[k];   // keep only what we read
          known = true;
        }
        send({ type: 'subscribe_entities', entity_ids: watched(el.ids) });
        if (!el._seeded) { el._seeded = true; el.seedSnow(send); }
      } else if (m.type === 'result') {
        const p = pending.get(m.id); if (p) { pending.delete(m.id); m.success ? p.res(m.result) : p.rej(m.error); }
      } else if (m.type === 'event' && m.event) {
        const e = m.event;
        for (const [k, v] of Object.entries(e.a || {})) states[k] = { entity_id: k, state: v.s, attributes: v.a || {}, last_updated: v.lu };
        for (const [k, v] of Object.entries(e.c || {})) {
          const s = states[k] || (states[k] = { entity_id: k, state: '', attributes: {} });
          if (v['+']) { if ('s' in v['+']) s.state = v['+'].s; if (v['+'].a) s.attributes = Object.assign({}, s.attributes, v['+'].a); if (v['+'].lu) s.last_updated = v['+'].lu; }
          if (v['-'] && v['-'].a) { s.attributes = Object.assign({}, s.attributes); v['-'].a.forEach((a) => delete s.attributes[a]); }
        }
        (e.r || []).forEach((k) => delete states[k]);
        el.setStates(states);
      }
    };
    ws.onclose = () => { el.status = 'verbinding weg, opnieuw…'; el._text(); setTimeout(open, (wait = Math.min(wait * 2, 60000))); };
  };
  open();
}

/* demo scenes for testing (index.html?demo=regen) */
const DEMO = {
  zon: [12.3, { cloud: 0, wind: 3, gust: 5, temp: 6, max: 8, min: 3, sun10: 10, rad: 250 }],
  wind: [13.4, { cloud: 20, wind: 42, gust: 68, dir: 230, temp: 6, sun10: 9, rad: 220, code: 'geel', warn: 'windstoten' }],
  laagzon: [9.4, { cloud: 5, wind: 5, gust: 8, dir: 150, temp: 3, sun10: 8, rad: 70, max: 6, min: 1 }],
  half: [10.3, { cloud: 55, wind: 16, gust: 25, dir: 240, temp: 5, sun10: 6, rad: 180, max: 7, min: 2 }],
  grijs: [14.2, { cloud: 95, base: 600, wind: 12, gust: 18, temp: 6, sun10: 0, rad: 60, max: 7, min: 3 }],
  mist: [9.3, { cloud: 10, vis: 200, base: 30, hum: 100, wind: 2, gust: 4, dir: 120, temp: 1, grass: -1, sun10: 2, rad: 40 }],
  motregen: [11.6, { cloud: 100, base: 250, vis: 4000, hum: 97, wind: 10, temp: 6, rain: 0.3, sun10: 0, rad: 30 }],
  regen: [8.9, { cloud: 100, base: 500, wind: 25, gust: 40, dir: 250, temp: 8, rain: 2.5, dryFrom: Date.now() + 9e6, sun10: 0, rad: 20 }],
  onweer: [15.4, { cloud: 100, wind: 50, gust: 80, dir: 260, temp: 11, rain: 8, cond: 'lightning-rainy', code: 'oranje', warn: 'onweer', sun10: 0, rad: 15 }],
  hagel: [13.1, { cloud: 100, wind: 30, gust: 55, dir: 250, temp: 4, rain: 4, cond: 'hail', sun10: 0, rad: 40 }],
  sneeuw: [15.9, { cloud: 90, wind: 12, gust: 20, dir: 40, temp: -1, rain: 1.2, sun10: 0, rad: 20, max: 0, min: -3 }],
  natte: [12.8, { cloud: 100, wind: 20, gust: 32, dir: 30, temp: 1, rain: 1.5, sun10: 0, rad: 30 }],
  sneeuwdek: [11.8, { cloud: 10, wind: 6, gust: 9, dir: 60, temp: -2, grass: -6, sun10: 9, rad: 160, max: -1, min: -6, lying: 1 }],
  dooi: [13.0, { cloud: 60, wind: 14, gust: 22, dir: 220, temp: 4, sun10: 3, rad: 80, max: 5, min: 0, lying: 0.3 }],
  nacht: [22.6, { cloud: 0, wind: 4, gust: 6, temp: -3, grass: -5, sun10: 0, rad: 0, maxT: 4, minT: -4 }],
  /* clouds (a third value: the date, MM-DD, for the season and the sun) */
  stapel: [13.2, { cloud: 8, base: 1100, wind: 9, gust: 13, dir: 240, temp: 18, max: 20, min: 9, sun10: 10, rad: 780 }, '06-10'],
  losse: [13.5, { cloud: 30, base: 900, wind: 11, gust: 16, dir: 250, temp: 16, max: 17, min: 8, sun10: 8, rad: 640 }, '05-20'],
  zomer: [14.2, { cloud: 60, base: 1300, wind: 12, gust: 18, dir: 230, temp: 25, max: 27, min: 14, sun10: 6, rad: 560 }, '07-15'],
  strook: [11.2, { cloud: 45, base: 1000, wind: 12, gust: 18, dir: 220, temp: 9, max: 11, min: 5, sun10: 4, rad: 150 }, '10-20'],
  wolkenstraat: [12.4, { cloud: 50, base: 1100, wind: 30, gust: 45, dir: 250, temp: 12, max: 13, min: 7, sun10: 5, rad: 300 }, '09-28'],
  hoogbasis: [11.4, { cloud: 50, base: 3500, wind: 8, gust: 12, dir: 200, temp: 13, max: 15, min: 6, sun10: 7, rad: 420 }, '04-26'],
  sluier: [12.8, { cloud: 5, wind: 7, gust: 10, dir: 190, temp: 14, max: 16, min: 6, sun10: 10, rad: 330 }, '05-10'],
  hoogdicht: [12.1, { cloud: 95, base: 3500, wind: 10, gust: 15, dir: 210, temp: 10, max: 11, min: 6, sun10: 0, rad: 120 }, '03-30'],
  nevelbank: [10.6, { cloud: 40, base: 500, vis: 6000, hum: 93, wind: 5, gust: 8, dir: 160, temp: 7, max: 9, min: 4, sun10: 3, rad: 90 }, '11-12'],
  avondrood: [17.05, { cloud: 45, base: 1300, wind: 9, gust: 14, dir: 240, temp: 8, maxT: 10, minT: 4, sun10: 0, rad: 5 }, '11-02'],
  ochtendgloren: [7.4, { cloud: 40, base: 1300, wind: 6, gust: 9, dir: 120, temp: 9, max: 17, min: 8, sun10: 0, rad: 5 }, '04-15'],
  buien: [15.2, { cloud: 50, base: 900, wind: 18, gust: 35, dir: 250, temp: 14, max: 16, min: 9, rain: 1.5, cond: 'rainy', sun10: 4, rad: 300 }, '06-20'],
  ijzel: [9.4, { cloud: 100, base: 300, wind: 12, gust: 18, dir: 120, temp: -1, grass: -2, rain: 0.8, cond: 'rainy', sun10: 0, rad: 15, max: 1, min: -2 }, '01-12'],
  storm: [14.6, { cloud: 70, base: 700, wind: 82, gust: 115, dir: 250, temp: 9, max: 10, min: 6, cond: 'cloudy', sun10: 2, rad: 60, code: 'oranje', warn: 'zware windstoten' }, '11-20'],
  laaghangend: [11.3, { cloud: 100, base: 100, vis: 3000, hum: 90, wind: 8, gust: 12, dir: 200, temp: 6, max: 7, min: 4, sun10: 0, rad: 25 }, '11-25'],
  nachtwolken: [23.2, { cloud: 50, base: 1200, wind: 9, gust: 14, dir: 240, temp: 6, maxT: 9, minT: 3, sun10: 0, rad: 0 }, '01-20'],
};

/* index.html: <echo-screensaver standalone> */
const page = document.querySelector('echo-screensaver[standalone]');
if (page) {
  const q = new URLSearchParams(location.search);
  page.cfg = { prefix: q.get('prefix') || undefined, weather: q.get('weather') || undefined, debug: q.has('debug'), fps: +q.get('fps') || undefined, wind: q.get('wind') || undefined, windWidth: q.get('windbreedte') || undefined,
    datum: q.get('datum') || undefined, vallen: q.get('vallen') || undefined, sneeuwdek: q.has('sneeuwdek') ? +q.get('sneeuwdek') : undefined };
  page.standalone = true;
  if (q.get('demo') in DEMO) { const [h, d, dt] = DEMO[q.get('demo')]; if (dt && !page.cfg.datum) page.cfg.datum = dt; page.setDemo(d, q.has('nu') ? null : h); page.status = 'demo'; }
  else { if (!q.has('fresh')) page.useCache(loadCache()); connect(page, q); }
}
export { EchoScreensaver, discover, readWeather, interpret, sunAt, moonAt, VERSION };
