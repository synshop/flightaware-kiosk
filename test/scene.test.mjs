import test from 'node:test';
import assert from 'node:assert/strict';
import { LAS, FIELD, CEILING, belowCeiling, height, ground, camera, clipNear } from '../public/scene.js';

test('the scene is centred on LAS', () => {
  const [x, y] = ground(LAS.lat, LAS.lon, 50);
  assert.ok(Math.hypot(x, y) < 1e-9);
  const n = ground(LAS.lat + 50 / 60, LAS.lon, 50);
  assert.ok(Math.abs(n[0]) < 0.01 && Math.abs(n[1] - 1) < 0.01);
});
test('height runs from the airfield to the ceiling', () => {
  assert.equal(height(FIELD), 0);
  assert.equal(height(0), 0);
  assert.ok(height(10000) > 0 && height(10000) < height(CEILING));
  assert.equal(height(40000), height(CEILING));
});
test('the ceiling hides high aircraft, but never an emergency', () => {
  assert.equal(belowCeiling({ alt: CEILING }), true);
  assert.equal(belowCeiling({ alt: CEILING + 25 }), false);
  assert.equal(belowCeiling({ alt: null }), true);
  assert.equal(belowCeiling({ alt: 39000, emergency: 'Emergency' }), true);
});
test('the whole scene fits any screen, with far things smaller and high things higher', () => {
  for (const [w, h] of [[1600, 1070], [714, 480], [400, 900]]) {
    const p = camera(w, h);
    for (let d = 0; d < 360; d += 5) for (const z of [0, height(CEILING)]) {
      const [x, y] = p(Math.sin(d * Math.PI / 180), Math.cos(d * Math.PI / 180), z);
      assert.ok(x >= 39 && x <= w - 39 && y >= 29 && y <= h - 39, `${w}x${h} at ${d}`);
    }
    assert.ok(p(0.1, 0.9)[0] < p(0.1, -0.9)[0]);
    assert.ok(p(0, 0, 0.2)[1] < p(0, 0, 0)[1]);
  }
});
test('map lines are cut in front of the camera', () => {
  assert.deepEqual(clipNear([[0, 0], [0, 1]]), [[0, 0], [0, 1]]);
  assert.deepEqual(clipNear([[0, -9], [1, -9]]), []);
  const cut = clipNear([[0, 0], [0, -9], [2, -9], [2, 0]]);
  assert.equal(cut.length, 4);
  assert.ok(cut.every(p => p[1] >= -1.3));
});
