// Replays a recorded aircraft.json: aircraft fly on along their recorded track, restarting every two minutes.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { advance } from './public/feed.js';

const LOOP_S = 120;

export async function loadSample(dir) {
  const read = async name => JSON.parse(await readFile(join(dir, `${name}.json`), 'utf8'));
  const [data, info] = [await read('aircraft'), await read('receiver')];
  const start = Date.now();
  return {
    receiver: () => ({ ...info }),
    aircraft: () => {
      const t = ((Date.now() - start) / 1000) % LOOP_S;
      return { ...data, now: data.now + t, aircraft: data.aircraft.map(a =>
        a.lat !== undefined && a.alt_baro !== 'ground' && a.gs && a.track !== undefined
          ? { ...a, ...advance(a.lat, a.lon, a.track, a.gs, t) } : a) };
    },
  };
}
