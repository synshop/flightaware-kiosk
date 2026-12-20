// Pure functions: turn dump1090-fa JSON into what the UI draws.
const RAD = Math.PI / 180;

export function polar(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const bearing = Math.atan2(Math.sin(dl) * Math.cos(p2),
    Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / RAD;
  return { dist: 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(h))), bearing: (bearing + 360) % 360 };
}

// Move a position along its track, to keep motion smooth between updates.
export function advance(lat, lon, track, gs, seconds) {
  const nm = gs * seconds / 3600;
  return { lat: lat + nm * Math.cos(track * RAD) / 60,
    lon: lon + nm * Math.sin(track * RAD) / (60 * Math.cos(lat * RAD)) };
}

const AIRLINES = { AAL: 'American', AAY: 'Allegiant', ACA: 'Air Canada', AFR: 'Air France', ASA: 'Alaska', BAW: 'British Airways',
  DAL: 'Delta', DLH: 'Lufthansa', EDV: 'Endeavor Air', EJA: 'NetJets', ENY: 'Envoy Air', FDX: 'FedEx', FFT: 'Frontier',
  GTI: 'Atlas Air', HAL: 'Hawaiian', JBU: 'JetBlue', JAL: 'Japan Airlines', KLM: 'KLM', LXJ: 'Flexjet', QXE: 'Horizon Air',
  RPA: 'Republic', SKW: 'SkyWest', SWA: 'Southwest', UAE: 'Emirates', UAL: 'United', UPS: 'UPS', VIR: 'Virgin Atlantic', VOI: 'Volaris', WJA: 'WestJet' };
const CATEGORIES = { A1: 'Light aircraft', A2: 'Small aircraft', A3: 'Large aircraft', A4: 'Large aircraft', A5: 'Heavy aircraft',
  A6: 'High performance', A7: 'Helicopter', B1: 'Glider', B2: 'Balloon', B4: 'Ultralight', B6: 'Drone' };
const EMERGENCIES = { 7500: 'Hijack', 7600: 'Radio failure', 7700: 'Emergency' };

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function normalize(raw, center) {
  const flight = (raw.flight || '').trim();
  const gs = num(raw.gs), canHover = raw.category === 'A7' || /^B/.test(raw.category || '');
  // Some parked aircraft report an altitude, so anything fixed-wing this slow is on the ground too.
  const ground = raw.alt_baro === 'ground' || (gs !== null && gs < 30 && !canHover);
  const lat = num(raw.lat), lon = num(raw.lon), age = num(raw.seen_pos) ?? 0;
  const hasPos = lat !== null && lon !== null && age < 60;
  const airline = /^[A-Z]{3}\d/.test(flight) ? AIRLINES[flight.slice(0, 3)] : undefined;
  return {
    hex: raw.hex, name: flight || raw.hex.replace('~', '').toUpperCase(), ground,
    operator: airline || CATEGORIES[raw.category] || (flight ? 'Aircraft' : 'No callsign yet'),
    alt: ground ? 0 : num(raw.alt_baro) ?? num(raw.alt_geom),
    gs, track: (ground ? num(raw.true_heading) : null) ?? num(raw.track) ?? num(raw.true_heading), rate: num(raw.baro_rate) ?? num(raw.geom_rate),
    squawk: raw.squawk || null, emergency: EMERGENCIES[raw.squawk] || null,
    lat: hasPos ? lat : null, lon: hasPos ? lon : null, age, seen: num(raw.seen) ?? 0,
    ...(hasPos && center ? polar(center.lat, center.lon, lat, lon) : { dist: null, bearing: null }),
  };
}

export function parseFeed(data, center) {
  return (data.aircraft || []).filter(a => a.hex && (a.seen ?? 0) < 60).map(a => normalize(a, center))
    // At the gate: on the ground and not moving. Taxiing aircraft stay.
    .filter(a => !a.ground || (a.gs ?? 0) >= 3 || a.emergency)
    // Entries with only an ID tell a viewer nothing.
    .filter(a => a.lat !== null || a.alt !== null || a.emergency || a.operator !== 'No callsign yet' && a.name !== a.hex.toUpperCase())
    .sort((a, b) => !!b.emergency - !!a.emergency || a.ground - b.ground || (a.dist ?? Infinity) - (b.dist ?? Infinity));
}

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = deg => POINTS[Math.round(deg / 45) % 8];

export const RANGES = [10, 25, 50, 100, 150, 200, 250];

// Aircraft keep their place in the list for as long as they are in range. New ones join at the end, and one
// that drops out returns to its old place if it is back within five minutes.
export function keepOrder(aircraft, places, now) {
  for (const [hex, p] of places) if (now - p.seen > 5 * 60e3) places.delete(hex);
  let last = Math.max(0, ...[...places.values()].map(p => p.n));
  for (const { hex } of aircraft) places.set(hex, { n: places.get(hex)?.n ?? ++last, seen: now });
  return [...aircraft].sort((a, b) => places.get(a.hex).n - places.get(b.hex).n);
}

// Route databases list a flight number's usual route, which may not be what this aircraft is flying.
// Accept it only if position, heading and climb are consistent with it.
export function routeFits(a, { origin, destination }) {
  if (a.lat === null) return false;
  const from = polar(a.lat, a.lon, origin.lat, origin.lon), to = polar(a.lat, a.lon, destination.lat, destination.lon);
  const total = polar(origin.lat, origin.lon, destination.lat, destination.lon).dist;
  if (a.ground) return Math.min(from.dist, to.dist) < 10;
  if (from.dist + to.dist - total > Math.max(80, total * 0.15)) return false;
  if (from.dist < 40 && to.dist > 80 && a.rate !== null && a.rate < -500) return false; // descending into the origin
  if (to.dist < 40 && from.dist > 80 && a.rate !== null && a.rate > 500) return false; // climbing out of the destination
  // Low aircraft are arriving or departing, so the matching airport must be close by.
  if (a.alt !== null && a.alt < 20000) {
    if (a.rate !== null && a.rate > 500 && from.dist > 100) return false;
    if (a.rate !== null && a.rate < -500 && to.dist > 100) return false;
    if (a.alt < 10000 && Math.min(from.dist, to.dist) > 100) return false;
  }
  const off = a.track === null ? 0 : Math.abs((a.track - to.bearing + 540) % 360 - 180);
  return from.dist < 60 || to.dist < 60 || off < 90; // near an airport, heading says little
}
