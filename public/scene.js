// The 3D view: a disc of ground around LAS seen in perspective from the south, with altitude drawn upwards.
import { polar } from './feed.js';

export const LAS = { lat: 36.0801, lon: -115.1522 };
export const FIELD = 2181; // ft, elevation of LAS. Altitudes are above sea level, so the ground is drawn here.
export const CEILING = 25000; // ft
// Height of the ceiling relative to the radius of the disc. True to scale, 25,000 ft over 50 nm would look flat.
const HEIGHT = 0.4;
const TILT = 30 * Math.PI / 180, DISTANCE = 3; // the camera's angle above the horizon, and how far away it is
const NEAR = -1.3; // map lines are cut off here, safely in front of the camera

export const belowCeiling = a => !!a.emergency || a.alt === null || a.alt <= CEILING;
export const height = alt => HEIGHT * Math.min(1, Math.max(0, (alt - FIELD) / (CEILING - FIELD)));

// Ground position with the disc's radius as 1: x east, y north.
export function ground(lat, lon, range) {
  const { dist, bearing } = polar(LAS.lat, LAS.lon, lat, lon), b = bearing * Math.PI / 180;
  return [dist / range * Math.sin(b), dist / range * Math.cos(b)];
}

const look = (x, y, z) => {
  const depth = DISTANCE + y * Math.cos(TILT) - z * Math.sin(TILT);
  return [x / depth, -(y * Math.sin(TILT) + z * Math.cos(TILT)) / depth];
};

// A function from (x, y, z) to pixels that fits the whole scene, ground to ceiling, inside the margins.
export function camera(w, h, { side = 40, top = 30, bottom = 40 } = {}) {
  let x1 = 0, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < 72; i++) for (const z of [0, HEIGHT]) {
    const [x, y] = look(Math.sin(i * Math.PI / 36), Math.cos(i * Math.PI / 36), z);
    x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const scale = Math.max(1, Math.min((w - 2 * side) / (2 * x1), (h - top - bottom) / (y1 - y0)));
  const cy = top + (h - top - bottom) / 2 - scale * (y0 + y1) / 2;
  const project = (x, y, z = 0) => { const p = look(x, y, z); return [w / 2 + p[0] * scale, cy + p[1] * scale]; };
  project.unit = DISTANCE / scale; // the size of one pixel at the centre of the scene
  return project;
}

// Cut a line or ring at the near edge, so nothing behind the camera is projected.
export function clipNear(points) {
  const out = [];
  points.forEach((p, i) => {
    const q = points[i - 1];
    if (q && (q[1] < NEAR) !== (p[1] < NEAR)) {
      const t = (NEAR - q[1]) / (p[1] - q[1]);
      out.push([q[0] + t * (p[0] - q[0]), NEAR]);
    }
    if (p[1] >= NEAR) out.push(p);
  });
  return out;
}
