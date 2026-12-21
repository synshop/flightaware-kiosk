import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { demoAircraft, demoReceiver, demoRoute } from './demo.mjs';
import { loadSample } from './sample.mjs';
import { findRoute } from './routes.mjs';

const RECEIVER = (process.env.RECEIVER_URL || 'http://10.0.40.161:8080/skyaware').replace(/\/+$/, '');
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST || '127.0.0.1';
const ROTATE = Math.max(0, Number(process.env.ROTATE_SECONDS ?? 10) || 0);
const ROUTES = process.env.ROUTES !== '0';
const VIEW = (process.env.MAP_VIEW || 'flat').toLowerCase();
if (!['flat', '3d'].includes(VIEW)) throw new Error(`MAP_VIEW must be flat or 3d, not ${process.env.MAP_VIEW}`);
const DEMO = process.env.DEMO === '1';
const SAMPLE = !DEMO && process.env.SAMPLE ? await loadSample(process.env.SAMPLE) : null;
const MODE = DEMO ? 'demo' : SAMPLE ? 'sample' : 'live';

const STATIC = {
  '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'], '/feed.js': ['feed.js', 'text/javascript'],
  '/scene.js': ['scene.js', 'text/javascript'],
  '/map.json': ['map.json', 'application/json'],
};

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(body);
}
const json = (res, status, value) => send(res, status, 'application/json', JSON.stringify(value));

async function receiver(name) {
  if (DEMO) return name === 'aircraft' ? demoAircraft() : demoReceiver();
  if (SAMPLE) return SAMPLE[name]();
  const r = await fetch(`${RECEIVER}/data/${name}.json`, { signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error(`receiver answered HTTP ${r.status}`);
  return r.json();
}

const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (STATIC[path]) {
      const [file, type] = STATIC[path];
      return send(res, 200, type, await readFile(new URL(`public/${file}`, import.meta.url)));
    }
    if (path === '/api/aircraft') return json(res, 200, await receiver('aircraft'));
    if (path.startsWith('/api/route/')) {
      const callsign = path.slice(11);
      return json(res, 200, !ROUTES ? null : DEMO ? demoRoute(callsign) : await findRoute(callsign));
    }
    if (path === '/api/receiver') {
      const info = await receiver('receiver');
      // Optional override, for receivers that don't publish their position.
      if (process.env.LAT && process.env.LON) Object.assign(info, { lat: +process.env.LAT, lon: +process.env.LON });
      return json(res, 200, { ...info, mode: MODE, rotateSeconds: ROTATE, routes: ROUTES, view: VIEW });
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, 502, { error: e.name === 'TimeoutError' ? 'timed out' : e.cause?.code || e.message });
  }
});
server.listen(PORT, HOST, () =>
  console.log(`Kiosk on http://${HOST}:${server.address().port} (${MODE === 'live' ? RECEIVER : `${MODE} data`})`));
// Node ignores these by default as a container's main process, which makes stopping slow.
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
