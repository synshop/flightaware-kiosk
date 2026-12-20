// Simulated receiver, in dump1090-fa's JSON format. Used only when DEMO=1.
import { parseFeed, polar, routeFits } from './public/feed.js';

const LAT = 36.17, LON = -115.14; // central Las Vegas, where the built-in map is
const NAMES = ['UAL1482','SWA2291','DAL806','AAL1177','FFT614','SKW5320','FDX1409','UPS2914','N482PD','BAW219',
  'ASA662','JBU971','N17GX','UAL355','SWA418','DLH447','ENY3812','N905LF','RPA4561','UAL2076'];
const start = Date.now() / 1000;

const fleet = NAMES.map((flight, i) => {
  const r = k => { const x = Math.sin((i + 1) * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
  const light = flight.startsWith('N');
  return {
    flight, light, hex: (0xa00000 + Math.floor(r(1) * 0xfffff)).toString(16),
    bearing: r(2) * 360, dist: 6 + r(3) * (light ? 25 : 95), track: r(4) * 360,
    gs: light ? 95 + r(5) * 60 : 280 + r(5) * 210,
    alt: light ? 6500 + r(6) * 4000 : 9000 + r(6) * 30000,
    rate: r(7) < 0.35 ? 1600 : r(7) < 0.65 ? -1400 : 0,
    squawk: String(1000 + Math.floor(r(8) * 600)).replace(/[89]/g, '3'),
  };
});

export function demoAircraft() {
  const now = Date.now() / 1000, t = now - start, rad = Math.PI / 180;
  const aircraft = fleet.map((f, i) => {
    // Fly back and forth along a straight leg through the starting point.
    const leg = f.light ? 20 : 120, speed = f.gs / 3600;
    const phase = (t * speed) % (2 * leg), out = phase < leg;
    const along = out ? phase : 2 * leg - phase;
    const x = f.dist * Math.sin(f.bearing * rad) + along * Math.sin(f.track * rad);
    const y = f.dist * Math.cos(f.bearing * rad) + along * Math.cos(f.track * rad);
    const rate = out ? f.rate : -f.rate;
    const alt = Math.min(41000, Math.max(6000, f.alt + f.rate * Math.sin(Math.min(along / leg, 1) * 1.5) * 4));
    const a = {
      hex: f.hex, flight: f.flight.padEnd(8), alt_baro: Math.round(alt / 25) * 25, gs: f.gs,
      track: (f.track + (out ? 0 : 180)) % 360, baro_rate: rate, squawk: f.squawk,
      category: f.light ? 'A1' : 'A3', lat: LAT + y / 60, lon: LON + x / (60 * Math.cos(LAT * rad)),
      seen_pos: 0.3, seen: 0.1, rssi: -8 - i, mlat: [], tisb: [],
    };
    if (i === 5) { delete a.lat; delete a.lon; delete a.seen_pos; } // heard, but no position
    return a;
  });
  return { now, messages: Math.floor(t * 900), aircraft };
}
export const demoReceiver = () => ({ version: 'demo', refresh: 1000, history: 0, lat: LAT, lon: LON });

const CITIES = [['Las Vegas', 36.08, -115.15], ['Denver', 39.86, -104.67], ['Seattle', 47.45, -122.31], ['Houston', 29.98, -95.34], ['Chicago', 41.98, -87.9],
  ['Los Angeles', 33.94, -118.41], ['Phoenix', 33.43, -112.01], ['Minneapolis', 44.88, -93.22], ['Dallas', 32.9, -97.04],
  ['Salt Lake City', 40.79, -111.98], ['New York', 40.64, -73.78], ['Atlanta', 33.64, -84.43], ['San Francisco', 37.62, -122.38],
  ['Billings', 45.81, -108.54], ['Albuquerque', 35.04, -106.61]].map(([city, lat, lon]) => ({ city, code: '', lat, lon }));

// Invents a route that suits where the simulated aircraft is heading.
export function demoRoute(callsign) {
  const a = parseFeed(demoAircraft(), demoReceiver()).find(x => x.name === callsign);
  if (!a || a.lat === null || !/^[A-Z]{3}\d/.test(callsign)) return null;
  let best = null;
  for (const origin of CITIES) for (const destination of CITIES) {
    if (origin === destination || !routeFits(a, { origin, destination })) continue;
    const to = polar(a.lat, a.lon, destination.lat, destination.lon);
    const off = Math.abs((a.track - to.bearing + 540) % 360 - 180);
    const detour = polar(origin.lat, origin.lon, a.lat, a.lon).dist + to.dist
      - polar(origin.lat, origin.lon, destination.lat, destination.lon).dist;
    if (!best || detour + off * 3 < best.score) best = { score: detour + off * 3, origin, destination };
  }
  return best && { origin: best.origin, destination: best.destination };
}
