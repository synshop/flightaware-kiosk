import { parseFeed, polar, advance, compass, keepOrder, routeFits, RANGES } from './feed.js';
import { LAS, FIELD, CEILING, belowCeiling, height, ground, camera, clipNear } from './scene.js';

const $ = id => document.getElementById(id);
const canvas = $('scope'), ctx = canvas.getContext('2d');
const RAD = Math.PI / 180;
const POLL_MS = 1000, STALE_MS = 10000, PICK_MS = 45000, TRAIL_MS = 4 * 60000;

let center = null, approxCenter = false, mode = 'live';
let heard = []; // every aircraft in the feed; `aircraft` is the ones this view shows
let aircraft = [], receivedAt = 0, error = null;
let feedTime = null, feedAt = 0; // the receiver's own timestamp, and when we first saw it
const places = new Map(); // each aircraft's place in the list
const glides = new Map(); // corrections being eased in, see drawnAt
const DEFAULT_RANGE = 50; // nm
let range = DEFAULT_RANGE;
let view = 'flat', viewSet = false; // the server's MAP_VIEW chooses the first view; the button changes it
let picked = null, pickedAt = 0;
// The featured aircraft changes every rotateMs, until each one has had a turn.
let rotateMs = 10000, turn = null, turnAt = 0;
const shown = new Set();
const trails = new Map();

// Altitude sets hue: warm is low, cool is high.
const color = (a, alpha = 1) => a.emergency ? `rgb(255 107 94 / ${alpha})`
  : a.alt === null ? `rgb(163 175 191 / ${alpha})`
  : `hsl(${28 + Math.min(a.alt, 40000) / 40000 * 200} 80% 68% / ${alpha})`;
const fmt = n => Math.round(n).toLocaleString('en-US');
const altitude = a => a.ground ? 'On ground' : a.alt === null ? 'Unknown' : `${fmt(a.alt)} ft`;
const distance = a => a.dist === null ? 'No position' : `${a.dist < 10 ? a.dist.toFixed(1) : fmt(a.dist)} nm`;
const trend = a => a.ground || a.rate === null || Math.abs(a.rate) < 250 ? '' : a.rate > 0 ? ' ↑' : ' ↓';

async function getJSON(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
  const body = await r.json();
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
}

async function poll() {
  loadMap();
  try {
    if (!center || approxCenter) {
      const info = await getJSON('/api/receiver');
      mode = info.mode;
      rotateMs = info.rotateSeconds * 1000;
      routesOn = info.routes;
      if (!viewSet) { view = info.view === '3d' ? '3d' : 'flat'; viewSet = true; }
      if (Number.isFinite(info.lat) && Number.isFinite(info.lon)) { center = info; approxCenter = false; }
    }
    const data = await getJSON('/api/aircraft');
    if (!center) {
      // Receiver hides its location: centre on the traffic instead, and say so.
      const p = data.aircraft.filter(a => Number.isFinite(a.lat) && Number.isFinite(a.lon));
      if (p.length) {
        const mid = k => p.map(a => a[k]).sort((x, y) => x - y)[p.length >> 1];
        center = { lat: mid('lat'), lon: mid('lon') };
        approxCenter = true;
      }
    }
    const now = Date.now(), before = new Map(heard.map(a => [a.hex, drawnAt(a, now)]));
    heard = keepOrder(parseFeed(data, center), places, now);
    applyView();
    receivedAt = now;
    // The same file read twice is not a newer position, so its clock keeps running.
    if (data.now === undefined || data.now !== feedTime) { feedTime = data.now; feedAt = now; }
    startGlides(before, now);
    error = null;
    recordTrails();
  } catch (e) {
    error = e.name === 'TimeoutError' ? 'timed out' : e.message;
  }
  if (Date.now() - receivedAt > 60000) heard = aircraft = []; // too old to show as current
  render();
  setTimeout(poll, error ? 3000 : POLL_MS);
}

// The 3D view leaves out everything above its ceiling, from the list and the rotation too.
function applyView() { aircraft = view === '3d' ? heard.filter(belowCeiling) : heard; }

const heightOf = a => a.ground ? FIELD : a.alt;
// Where an aircraft should be now: its last reported position moved along its track.
function predict(a, now) {
  const alt = heightOf(a);
  if (a.lat === null || a.track === null || a.gs === null) return { lat: a.lat, lon: a.lon, alt };
  return { ...advance(a.lat, a.lon, a.track, a.gs, Math.min(a.age + (now - feedAt) / 1000, 20)), alt };
}
// Where it is drawn. A new report never matches the prediction exactly, so the difference fades out
// over a few seconds instead of showing as a jump.
const GLIDE_MS = 1200;
function drawnAt(a, now) {
  const p = predict(a, now), g = glides.get(a.hex);
  if (!g || p.lat === null) return p;
  const left = Math.exp(-(now - g.at) / GLIDE_MS);
  return { lat: p.lat + g.lat * left, lon: p.lon + g.lon * left, alt: p.alt === null ? null : p.alt + g.alt * left };
}
function startGlides(before, now) {
  glides.clear();
  for (const a of heard) {
    const old = before.get(a.hex), p = predict(a, now);
    if (old && old.lat !== null && p.lat !== null) glides.set(a.hex, { lat: old.lat - p.lat, lon: old.lon - p.lon,
      alt: old.alt === null || p.alt === null ? 0 : old.alt - p.alt, at: now });
  }
}

function recordTrails() {
  const now = Date.now();
  for (const a of heard) {
    if (a.lat === null) continue;
    const t = trails.get(a.hex) || [];
    const last = t.at(-1);
    if (!last || last.lat !== a.lat || last.lon !== a.lon) t.push({ lat: a.lat, lon: a.lon, alt: heightOf(a), at: now });
    trails.set(a.hex, t);
  }
  for (const [hex, t] of trails) {
    while (t.length && now - t[0].at > TRAIL_MS) t.shift();
    if (!t.length) trails.delete(hex);
  }
}

function focused() {
  const choice = picked && Date.now() - pickedAt < PICK_MS && aircraft.find(a => a.hex === picked);
  if (choice) return { a: choice, why: 'Selected' };
  picked = null;
  const closest = aircraft.filter(x => x.dist !== null && !x.ground).sort((x, y) => x.dist - y.dist)[0];
  const a = aircraft.find(x => x.emergency) || (rotateMs && aircraft.find(x => x.hex === turn)) || closest || aircraft[0];
  const position = aircraft.filter(x => shown.has(x.hex)).length;
  return { a, why: a && a === closest && !approxCenter ? 'Closest to you'
    : rotateMs ? `Flight ${position} of ${aircraft.length}` : 'Now tracking' };
}

function rotate() {
  if (!rotateMs || !aircraft.length) return;
  const now = Date.now();
  // A tapped aircraft or an emergency holds the screen.
  if (focused().why === 'Selected' || aircraft.some(a => a.emergency)) { turnAt = now; return; }
  if (now - turnAt < rotateMs && aircraft.some(a => a.hex === turn)) return;
  // Tracking who has been shown, not a list index, survives aircraft coming and going.
  let next = aircraft.find(a => !shown.has(a.hex));
  if (!next) {
    shown.clear();
    next = aircraft.find(a => a.hex !== turn) || aircraft[0];
  }
  shown.add(next.hex);
  turn = next.hex; turnAt = now;
  render();
}
setInterval(rotate, 200);
function pick(hex) { picked = hex; pickedAt = Date.now(); render(); }

// Routes by callsign: undefined = not asked, null = none known.
let routesOn = false;
const routes = new Map();
async function loadRoute(a) {
  if (!routesOn || !a || !/^[A-Z]{3}\d[A-Z0-9]{0,4}$/.test(a.name)) return;
  const known = routes.get(a.name);
  if (known && Date.now() - known.at < (known.route ? 6 * 3600e3 : 5 * 60e3)) return;
  const entry = { route: known?.route ?? null, at: Date.now() };
  routes.set(a.name, entry);
  try { entry.route = await getJSON(`/api/route/${a.name}`); render(); } catch { /* shown without a route */ }
  if (routes.size > 2000) routes.delete(routes.keys().next().value);
}

const rows = new Map();
let scrolledTo = null;
function row(hex) {
  const li = document.createElement('li'), button = document.createElement('button');
  const parts = ['i', 'b', 'span', 'span'].map(t => document.createElement(t));
  parts[2].className = 'alt';
  button.append(...parts);
  button.onclick = () => pick(hex);
  li.append(button);
  return { li, button, parts };
}

function render() {
  const stale = Date.now() - receivedAt > STALE_MS;
  const status = $('status');
  status.classList.toggle('bad', !!error && stale);
  status.classList.toggle('live', mode === 'live' && receivedAt > 0 && !(error && stale));
  status.textContent = error && stale ? `Can't reach receiver (${error}). Retrying`
    : !receivedAt ? 'Connecting'
    : [{ demo: 'Demo data, not real aircraft', sample: 'Replaying recorded data' }[mode] || 'Live', approxCenter && 'centre is approximate'].filter(Boolean).join(', ');

  const { a, why } = focused();
  $('range').textContent = `${range} nm`;
  $('view').textContent = view === '3d' ? 'Flat map' : '3D map'; // what a tap switches to
  $('f-why').textContent = a ? a.emergency ? `${a.emergency}, squawk ${a.squawk}` : why : '';
  $('f-why').classList.toggle('bad', !!a?.emergency);
  $('f-name').textContent = a ? a.name : receivedAt && !error ? 'Clear skies' : 'No data';
  loadRoute(a);
  if (rotateMs) loadRoute(aircraft.find(x => !shown.has(x.hex))); // have the next one ready
  const route = a && routes.get(a.name)?.route;
  $('f-route').textContent = route && routeFits(a, route) ? `${route.origin.city} → ${route.destination.city}` : '';
  $('f-op').textContent = a ? a.operator : receivedAt && !error ? 'Nothing in range right now' : '';
  $('f-alt').textContent = a ? altitude(a) + trend(a) : '–';
  $('f-gs').textContent = a?.gs != null ? `${fmt(a.gs)} kt` : '–';
  $('f-dist').textContent = a ? distance(a) + (a.dist !== null ? ` ${compass(a.bearing)}` : '') : '–';
  $('f-track').textContent = a?.track != null ? `${fmt(a.track)}° ${compass(a.track)}` : '–';

  const flying = aircraft.filter(x => !x.ground).length;
  $('count').textContent = aircraft.length || (receivedAt && !error) ? `${flying} in the air${aircraft.length > flying ? `, ${aircraft.length - flying} on the ground` : ''}${view === '3d' ? `, below ${fmt(CEILING)} ft` : ''}` : '';
  const list = $('list');
  const live = new Set(aircraft.map(x => x.hex));
  for (const [hex, r] of rows) if (!live.has(hex)) { r.li.remove(); rows.delete(hex); }
  aircraft.forEach((x, i) => {
    if (!rows.has(x.hex)) rows.set(x.hex, row(x.hex));
    const { li, button, parts } = rows.get(x.hex);
    // Text comes from radio broadcasts, so it only ever goes in as textContent.
    parts[0].style.background = color(x);
    parts[1].textContent = x.name;
    parts[1].className = x.emergency ? 'emergency' : '';
    parts[2].textContent = altitude(x) + trend(x);
    parts[3].textContent = distance(x);
    button.setAttribute('aria-pressed', String(x.hex === a?.hex));
    if (list.children[i] !== li) list.insertBefore(li, list.children[i] || null);
  });
  if (a && a.hex !== scrolledTo) {
    const { li } = rows.get(a.hex);
    list.scrollTo({ top: li.offsetTop - (list.clientHeight - li.offsetHeight) / 2, behavior: 'smooth' });
    scrolledTo = a.hex;
  }
}

// The line map is drawn once per size, range, view and centre, then reused for every frame.
let map = null, mapLoading = false;
async function loadMap() {
  if (map || mapLoading) return;
  mapLoading = true;
  try { map = await getJSON('/map.json'); } catch { /* the radar works without it; tried again next poll */ }
  mapLoading = false;
}
const MAP_STYLE = [ // layer, colour, width, widest range shown
  ['state', '#54627a', 1, 250, [6, 5]], ['road', '#26354a', 1, 50], ['highway', '#2f4159', 1.25, 100],
  ['interstate', '#465d7c', 1.75, 250], ['runway', '#8fa1b8', 2, 50],
];
const mapLayer = document.createElement('canvas');
let mapKey = '';
// `points` turns a list of [lat, lon] into pixels.
function drawMap(w, h, dpr, origin, points, clip) {
  const key = [w, h, dpr, range, view, origin.lat, origin.lon].join();
  if (key !== mapKey) {
    mapKey = key;
    mapLayer.width = canvas.width; mapLayer.height = canvas.height;
    const g = mapLayer.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineJoin = 'round';
    if (clip) { clip(g); g.clip(); }
    const trace = line => {
      const places = [];
      for (let i = 0; i < line.length; i += 2) places.push([line[i] / 1e4, line[i + 1] / 1e4]);
      points(places).forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...p));
    };
    g.fillStyle = '#17304a';
    for (const rings of map.layers.water) { g.beginPath(); rings.forEach(trace); g.fill('evenodd'); }
    for (const [layer, color, width, widest, dash = []] of MAP_STYLE) {
      if (range > widest) continue;
      g.strokeStyle = color; g.lineWidth = width; g.setLineDash(dash);
      g.beginPath(); map.layers[layer].forEach(trace); g.stroke();
    }
  }
  ctx.drawImage(mapLayer, 0, 0, w, h);
}

let hits = [];
// CSS sizes everything in rem, so the root font size also tells the map how big to draw.
const uiScale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
function draw() {
  const k = uiScale(), dpr = (devicePixelRatio || 1) * k;
  const w = canvas.clientWidth / k, h = canvas.clientHeight / k;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const family = getComputedStyle(document.documentElement).fontFamily;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  hits = [];
  (view === '3d' ? draw3d : drawFlat)(w, h, dpr, family);
}

const PLANE = [[0, -9], [1.6, -3], [9, 2], [9, 4], [1.6, 2], [1.2, 6], [4, 8.5], [4, 10], [0, 9],
  [-4, 10], [-4, 8.5], [-1.2, 6], [-1.6, 2], [-9, 4], [-9, 2], [-1.6, -3]];

function drawFlat(w, h, dpr, family) {
  const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 34, scale = R / range;
  const xy = (lat, lon) => {
    const { dist, bearing } = polar(center.lat, center.lon, lat, lon);
    return [cx + dist * scale * Math.sin(bearing * RAD), cy - dist * scale * Math.cos(bearing * RAD)];
  };

  if (map && center) drawMap(w, h, dpr, center, line => line.map(p => xy(...p)));
  ctx.lineWidth = 1; ctx.strokeStyle = '#2b384b'; ctx.fillStyle = '#a3afbf';
  ctx.font = `13px ${family}`;
  const placed = []; // boxes that labels must keep clear of
  for (const f of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, 7); ctx.stroke();
    if (f === 0.5 || f === 1) {
      const x = cx + R * f * 0.707 + 8, y = cy + R * f * 0.707 + 10;
      ctx.fillText(`${range * f} nm`, x, y);
      placed.push([x - 26, y - 8, x + 26, y + 8]);
    }
  }
  ctx.font = `600 16px ${family}`;
  for (const [t, x, y] of [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]]) {
    const tx = cx + x * (R + 17), ty = cy + y * (R + 17);
    ctx.fillText(t, tx, ty);
    placed.push([tx - 9, ty - 9, tx + 9, ty + 9]);
  }
  placed.push([cx - 6, cy - 6, cx + 6, cy + 6]);
  ctx.fillStyle = '#f2efe6';
  ctx.beginPath(); ctx.arc(cx, cy, 4, 0, 7); ctx.fill();

  if (!center) return;
  const focus = focused().a?.hex;
  const now = Date.now();
  const order = [...aircraft].sort((a, b) => (b.hex === focus) - (a.hex === focus));
  for (const a of order) {
    if (a.lat === null) continue;
    const p = drawnAt(a, now), on = a.hex === focus;
    let [x, y] = xy(p.lat, p.lon);
    // The scale never changes by itself. A featured aircraft beyond the map is pinned to the edge, in its direction.
    const pin = on ? Math.min(1, (w / 2 - 40) / Math.abs(x - cx), (h / 2 - 40) / Math.abs(y - cy)) : 1, pinned = pin < 1;
    if (pinned) { x = cx + (x - cx) * pin; y = cy + (y - cy) * pin; }
    if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
    const quiet = a.ground && !on, half = on ? 25 : quiet ? 4 : 10;
    hits.push({ hex: a.hex, name: pinned ? `${a.name}, ${distance(a)}` : a.name, x, y, on, quiet });
    placed.push([x - half, y - half, x + half, y + half]); // labels keep clear of every plane

    const t = pinned ? [] : trails.get(a.hex) || [];
    ctx.lineWidth = on ? 3 : 2; ctx.strokeStyle = color(a, on ? 0.75 : 0.4);
    ctx.beginPath();
    t.forEach((q, i) => ctx[i ? 'lineTo' : 'moveTo'](...xy(q.lat, q.lon)));
    ctx.lineTo(x, y); ctx.stroke();

    ctx.save(); ctx.translate(x, y); ctx.fillStyle = color(a);
    ctx.beginPath();
    if (a.track === null || quiet) ctx.arc(0, 0, quiet ? 3 : 5, 0, 7); // parked aircraft stay small
    else {
      ctx.rotate(a.track * RAD); ctx.scale(on ? 1.7 : 1.15, on ? 1.7 : 1.15);
      for (const p of PLANE) ctx.lineTo(...p);
      ctx.closePath();
    }
    ctx.fill(); ctx.restore();
    if (on) {
      ctx.strokeStyle = '#f2efe6'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, 25, 0, 7); ctx.stroke();
    }
  }
  drawLabels(w, h, family, placed, xy);
}

function draw3d(w, h, dpr, family) {
  const project = camera(w, h), u = project.unit;
  const circle = (g, radius, z = 0) => {
    g.beginPath();
    for (let i = 0; i < 90; i++) g.lineTo(...project(radius * Math.sin(i * 4 * RAD), radius * Math.cos(i * 4 * RAD), z));
    g.closePath();
  };
  const placed = [], top = height(CEILING);
  const write = (text, x, y) => {
    ctx.fillText(text, x, y);
    const half = ctx.measureText(text).width / 2 + 2;
    placed.push([x - half, y - 9, x + half, y + 9]);
  };

  circle(ctx, 1); ctx.fillStyle = '#0a111b'; ctx.fill();
  if (map) drawMap(w, h, dpr, LAS, line => clipNear(line.map(p => ground(...p, range))).map(p => project(...p)), g => circle(g, 1));
  ctx.lineWidth = 1; ctx.strokeStyle = '#2b384b';
  for (const f of [0.25, 0.5, 0.75, 1]) { circle(ctx, f); ctx.stroke(); }
  // The ceiling, and an altitude scale up the west and east sides.
  circle(ctx, 1, top); ctx.stroke();
  ctx.strokeStyle = '#54627a'; ctx.fillStyle = '#a3afbf'; ctx.font = `13px ${family}`;
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(...project(side, 0)); ctx.lineTo(...project(side, 0, top));
    for (let ft = 5000; ft <= CEILING; ft += 5000) {
      const [x, y] = project(side, 0, height(ft));
      ctx.moveTo(x, y); ctx.lineTo(x - side * 6, y);
    }
    ctx.stroke();
  }
  for (const ft of [5000, 15000, CEILING]) {
    const [x, y] = project(-1, 0, height(ft));
    ctx.textAlign = 'left'; ctx.fillText(fmt(ft) + (ft === CEILING ? ' ft' : ''), x + 10, y);
    placed.push([x, y - 9, x + 70, y + 9]);
  }
  ctx.textAlign = 'center';
  for (const f of [0.5, 1]) { const [x, y] = project(f * 0.707, -f * 0.707); write(`${range * f} nm`, x + 8, y + 12); }
  ctx.font = `600 16px ${family}`;
  for (const [t, x, y] of [['N', 0, 1.07], ['E', 1.05, -0.06], ['S', 0, -1.07], ['W', -1.05, -0.06]]) write(t, ...project(x, y));
  const [lx, ly] = project(0, 0);
  ctx.fillStyle = '#f2efe6';
  ctx.beginPath(); ctx.ellipse(lx, ly, 5, 2.5, 0, 0, 7); ctx.fill();
  placed.push([lx - 6, ly - 4, lx + 6, ly + 4]);
  ctx.font = `600 14px ${family}`; write('LAS', lx, ly + 14);

  const focus = focused().a?.hex, now = Date.now(), planes = [];
  for (const a of aircraft) {
    const p = drawnAt(a, now), on = a.hex === focus;
    if (p.lat === null || p.alt === null) continue;
    let [x, y] = ground(p.lat, p.lon, range);
    const out = Math.hypot(x, y), pinned = out > 1;
    if (pinned && !on) continue;
    if (pinned) { x /= out; y /= out; } // as on the flat map: kept at the edge, in its direction
    planes.push({ a, on, pinned, x, y, z: height(p.alt) });
  }
  // Far to near, so closer aircraft cover those behind. The featured one is always on top.
  planes.sort((p, q) => p.on - q.on || q.y - p.y);
  for (const { a, on, pinned, x, y, z } of planes) {
    const quiet = a.ground && !on, [sx, sy] = project(x, y, z), [gx, gy] = project(x, y);
    const half = on ? 25 : quiet ? 4 : 12;
    hits.push({ hex: a.hex, name: pinned ? `${a.name}, ${distance(a)}` : a.name, x: sx, y: sy, on, quiet });
    placed.push([sx - half, sy - half, sx + half, sy + half]);

    // The path flown, at the height it was flown.
    ctx.strokeStyle = color(a, on ? 0.8 : 0.45); ctx.lineWidth = on ? 3 : 2;
    ctx.beginPath();
    let drawing = false;
    for (const q of pinned ? [] : trails.get(a.hex) || []) {
      const [qx, qy] = ground(q.lat, q.lon, range);
      if (q.alt === null || Math.hypot(qx, qy) > 1) { drawing = false; continue; }
      ctx[drawing ? 'lineTo' : 'moveTo'](...project(qx, qy, height(q.alt))); drawing = true;
    }
    if (drawing) ctx.lineTo(sx, sy);
    ctx.stroke();

    // A line down to the spot on the ground below.
    ctx.strokeStyle = color(a, on ? 0.9 : 0.45); ctx.lineWidth = on ? 2 : 1;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(gx, gy); ctx.stroke();
    ctx.fillStyle = color(a, on ? 1 : 0.6);
    ctx.beginPath(); ctx.ellipse(gx, gy, on ? 5 : 3, on ? 2.5 : 1.5, 0, 0, 7); ctx.fill();

    ctx.fillStyle = color(a);
    ctx.beginPath();
    if (a.track === null || quiet) ctx.arc(sx, sy, quiet ? 3 : 5, 0, 7);
    else {
      // The outline lies flat in the scene, so it is seen at the same angle as the map.
      const size = (on ? 2.3 : 1.6) * u, sin = Math.sin(a.track * RAD), cos = Math.cos(a.track * RAD);
      for (const [px, py] of PLANE) ctx.lineTo(...project(x + (px * cos - py * sin) * size, y - (px * sin + py * cos) * size, z));
      ctx.closePath();
    }
    ctx.fill();
    if (on) {
      ctx.strokeStyle = '#f2efe6'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(sx, sy, 27, 0, 7); ctx.stroke();
    }
  }
  hits.reverse(); // labels: the featured aircraft first, then near to far
  drawLabels(w, h, family, placed, (lat, lon) => {
    const p = ground(lat, lon, range);
    return Math.hypot(...p) < 0.97 ? project(...p) : null;
  });
}

// `xy` gives a place's position on screen, or null if it is out of view.
function drawLabels(w, h, family, placed, xy) {
  // Focused aircraft is labelled first; others are skipped where they would collide.
  for (const { name, x, y, on, quiet } of hits) {
    if (quiet) continue;
    ctx.font = `${on ? '600 18px' : '14px'} ${family}`; ctx.textAlign = 'left';
    const lw = ctx.measureText(name).width, gap = on ? 33 : 17;
    const fits = lx => lx > 0 && lx + lw < w &&
      !placed.some(b => lx < b[2] && lx + lw > b[0] && y - 10 < b[3] && y + 10 > b[1]);
    // Right side, then left. The focused aircraft is always labelled, even in a crowd.
    const lx = [x + gap, x - gap - lw].find(fits) ?? (on ? (x + gap + lw < w ? x + gap : x - gap - lw) : null);
    if (lx !== null) {
      ctx.fillStyle = on ? '#f2efe6' : '#c3ccd8';
      ctx.fillText(name, lx, y);
      placed.push([lx, y - 10, lx + lw, y + 10]);
    }
  }
  // Place names go last and give way to aircraft.
  ctx.textAlign = 'center';
  for (const [name, lat, lon, widest, kind] of map?.labels ?? []) {
    if (range > widest) continue;
    ctx.font = `${kind === 'water' ? 'italic ' : ''}13px ${family}`;
    const at = xy(lat, lon);
    if (!at || (view === '3d' && name === 'LAS')) continue; // the 3D view labels LAS itself
    const [x, py] = at, y = kind === 'airport' ? py + 16 : py, half = ctx.measureText(name).width / 2 + 3;
    if (x - half < 0 || x + half > w || y < 10 || y > h - 10) continue;
    if (placed.some(b => x - half < b[2] && x + half > b[0] && y - 9 < b[3] && y + 9 > b[1])) continue;
    ctx.fillStyle = kind === 'water' ? '#6f9cc4' : kind === 'airport' ? '#a3afbf' : '#8391a6';
    ctx.fillText(name, x, y);
    placed.push([x - half, y - 9, x + half, y + 9]);
  }
}

canvas.onclick = e => {
  const k = uiScale();
  const near = hits.map(t => ({ ...t, d: Math.hypot(t.x - e.offsetX / k, t.y - e.offsetY / k) })).sort((a, b) => a.d - b.d)[0];
  if (near && near.d < 40) pick(near.hex); else { picked = null; render(); }
};
$('view').onclick = () => {
  view = view === '3d' ? 'flat' : '3d';
  applyView(); render();
};
$('range').onclick = () => {
  range = RANGES[(RANGES.indexOf(range) + 1) % RANGES.length];
  render();
};

// 20 fps looks smooth at this scale and is easy on a Raspberry Pi.
setInterval(() => { if (!document.hidden) draw(); }, 50);
render();
poll();
