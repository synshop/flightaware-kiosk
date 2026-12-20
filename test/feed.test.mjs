import test from 'node:test';
import assert from 'node:assert/strict';
import { polar, advance, parseFeed, keepOrder, compass, routeFits } from '../public/feed.js';
import { demoAircraft, demoReceiver, demoRoute } from '../demo.mjs';

const c = { lat: 40, lon: -100 };

test('distance and bearing', () => {
  const n = polar(40, -100, 41, -100), e = polar(0, 0, 0, 1);
  assert.ok(Math.abs(n.dist - 60) < 0.2 && n.bearing === 0);
  assert.ok(Math.abs(e.dist - 60) < 0.2 && Math.abs(e.bearing - 90) < 1e-6);
  assert.equal(compass(350), 'N');
});
test('advance moves along the track', () => {
  const p = advance(40, -100, 90, 360, 10), r = polar(40, -100, p.lat, p.lon);
  assert.ok(Math.abs(r.dist - 1) < 0.01 && Math.abs(r.bearing - 90) < 0.1);
});
test('sparse, grounded and stale aircraft', () => {
  const out = parseFeed({ aircraft: [
    { hex: 'abc123', seen: 1 },
    { hex: 'a1', flight: 'UAL12   ', alt_baro: 'ground', gs: 12, lat: 40, lon: -100.1, seen: 1, seen_pos: 1 },
    { hex: 'a2', alt_geom: 5000, lat: 40, lon: -100, seen: 70, seen_pos: 70 },
    { hex: 'a3', lat: 40, lon: -100, seen: 1, seen_pos: 90 },
  ] }, c);
  assert.deepEqual(out.map(a => a.hex), ['a1']); // the others carry nothing but an ID
  assert.equal(out[0].name, 'UAL12'); assert.equal(out[0].operator, 'United'); assert.equal(out[0].ground, true);
});
test('gate aircraft are hidden, taxiing ones rank below flying ones', () => {
  const at = { lat: 40, lon: -100, seen: 1 };
  const out = parseFeed({ aircraft: [
    { ...at, hex: 'gate1', alt_baro: 'ground', gs: 0.1, category: 'A3' },
    { ...at, hex: 'gate2', alt_baro: 1950, gs: 0, category: 'A3' },
    { ...at, hex: 'gate3', alt_baro: 'ground' },
    { ...at, hex: 'taxi', alt_baro: 1950, gs: 15, track: 14, true_heading: 180, category: 'A3' },
    { ...at, hex: 'heli', alt_baro: 2500, gs: 5, category: 'A7', lat: 40.5 },
    { ...at, hex: '~0eab96', alt_baro: 9000, gs: 200, lat: 41 },
  ] }, c);
  assert.deepEqual(out.map(a => [a.name, a.ground]), [['HELI', false], ['0EAB96', false], ['TAXI', true]]);
  assert.equal(out[2].track, 180);
});
test('emergencies sort first', () => {
  const out = parseFeed({ aircraft: [{ hex: 'n', lat: 40, lon: -100 }, { hex: 'e', squawk: '7700', lat: 42, lon: -100 }] }, c);
  assert.equal(out[0].hex, 'e');
});
test('empty feed', () => assert.deepEqual(parseFeed({}, null), []));
test('aircraft keep their place in the list', () => {
  const places = new Map(), list = (hexes, now) => keepOrder([...hexes].map(hex => ({ hex })), places, now).map(a => a.hex).join('');
  assert.equal(list('abc', 0), 'abc');
  assert.equal(list('cab', 1000), 'abc', 're-sorted by distance');
  assert.equal(list('dca', 2000), 'acd', 'b leaves, d joins at the end');
  assert.equal(list('bdca', 3000), 'abcd', 'b comes back to its place');
  assert.equal(list('dc', 4000), 'cd');
  assert.equal(list('adc', 400000), 'adc', 'everyone gone too long: starts afresh');
});
test('demo data parses', () => assert.equal(parseFeed(demoAircraft(), demoReceiver()).length, 20));

test('routes must match what the aircraft is doing', () => {
  const route = { origin: { lat: 40, lon: -100 }, destination: { lat: 40, lon: -90 } }; // about 460 nm, eastbound
  const a = { lat: 40.2, lon: -95, track: 90, rate: 0, alt: 35000, ground: false };
  assert.equal(routeFits(a, route), true);
  assert.equal(routeFits({ ...a, track: 270 }, route), false, 'flying the other way');
  assert.equal(routeFits({ ...a, lat: 46 }, route), false, 'nowhere near');
  assert.equal(routeFits({ ...a, lon: -99.8, rate: -1200 }, route), false, 'landing at the origin');
  assert.equal(routeFits({ ...a, lon: -90.2, rate: 1800 }, route), false, 'leaving the destination');
  assert.equal(routeFits({ ...a, lon: -90.2, rate: -900, track: 200 }, route), true, 'manoeuvring to land');
  assert.equal(routeFits({ ...a, alt: 17200, rate: 2900 }, route), false, 'took off mid-route');
  assert.equal(routeFits({ ...a, alt: 12000, rate: -1200 }, route), false, 'landing mid-route');
  assert.equal(routeFits({ ...a, alt: 7000 }, route), false, 'low mid-route');
  assert.equal(routeFits({ ...a, alt: 33000, rate: 1200 }, route), true, 'step climb in cruise');
  assert.equal(routeFits({ ...a, lon: -99, alt: 17200, rate: 2900 }, route), true, 'leaving the origin');
  assert.equal(routeFits({ ...a, lat: null }, route), false);
});

test('demo routes suit the simulated aircraft', () => {
  const a = parseFeed(demoAircraft(), demoReceiver()).find(x => x.name === 'UAL355');
  assert.equal(routeFits(a, demoRoute('UAL355')), true);
  assert.equal(demoRoute('N17GX'), null);
  assert.equal(demoRoute('NOPE1'), null);
});
