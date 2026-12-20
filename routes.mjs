// Looks up a flight's usual route by callsign. Only the callsign is ever sent.
const URL_BASE = (process.env.ROUTES_URL || 'https://api.adsbdb.com/v0/callsign').replace(/\/+$/, '');
const HOUR = 3600e3, MAX = 5000;
const cache = new Map(); // callsign -> { route: Promise, expires }

export const isAirline = callsign => /^[A-Z]{3}\d[A-Z0-9]{0,4}$/.test(callsign);

function airport(a) {
  if (!a || !Number.isFinite(a.latitude) || !Number.isFinite(a.longitude)) return null;
  return { city: String(a.municipality || a.name || a.iata_code), code: String(a.iata_code || a.icao_code || ''),
    lat: a.latitude, lon: a.longitude };
}

async function lookup(callsign) {
  const r = await fetch(`${URL_BASE}/${callsign}`, { signal: AbortSignal.timeout(6000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`route service answered HTTP ${r.status}`);
  const f = (await r.json()).response?.flightroute;
  const origin = airport(f?.origin), destination = airport(f?.destination);
  return origin && destination ? { origin, destination } : null;
}

export async function findRoute(callsign) {
  if (!isAirline(callsign)) return null;
  const hit = cache.get(callsign);
  if (hit && hit.expires > Date.now()) return hit.route;
  if (cache.size >= MAX) cache.delete(cache.keys().next().value);
  const entry = { expires: Date.now() + 12 * HOUR };
  // Routes are a nice-to-have: on failure show nothing, and try again in a few minutes.
  entry.route = lookup(callsign).catch(e => {
    entry.expires = Date.now() + 3 * 60e3;
    console.error(`Route lookup failed: ${e.cause?.code || e.message}`);
    return null;
  });
  cache.set(callsign, entry);
  return entry.route;
}
