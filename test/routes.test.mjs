import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

test('route lookups: cached, airline-only, failure-safe', async t => {
  const asked = [];
  const ap = (municipality, latitude, longitude) => ({ municipality, latitude, longitude, iata_code: 'XXX' });
  const api = http.createServer((q, r) => {
    asked.push(q.url);
    r.statusCode = q.url === '/UAL1' ? 200 : q.url === '/UAL2' ? 404 : 500;
    r.end(JSON.stringify({ response: { flightroute: { origin: ap('Las Vegas', 36, -115), destination: ap('Denver', 39, -104) } } }));
  });
  await new Promise(done => api.listen(0, '127.0.0.1', done));
  t.after(() => api.close());
  process.env.ROUTES_URL = `http://127.0.0.1:${api.address().port}`;
  const { findRoute } = await import('../routes.mjs');
  const [one, two] = await Promise.all([findRoute('UAL1'), findRoute('UAL1')]);
  assert.equal(one.destination.city, 'Denver');
  assert.equal(two, one);
  assert.equal(await findRoute('UAL2'), null);
  assert.equal(await findRoute('UAL2'), null);
  assert.equal(await findRoute('UAL3'), null);
  assert.equal(await findRoute('N592CL'), null);
  assert.equal(await findRoute('../x'), null);
  assert.deepEqual(asked, ['/UAL1', '/UAL2', '/UAL3']);
});
