const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');
const matchingRoutes = require('../routes/matching');

test.after(() => new Promise((resolve) => db.close(() => resolve())));

async function withServer(fn) {
  const app = express();
  app.use('/api/matching', matchingRoutes);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

test('existing requirement matching endpoint still returns ranked matches', async () => {
  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/matching/requirement/req_1`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.requirement.id, 'req_1');
    assert.ok(body.totalMatches === body.matches.length);
    assert.ok(body.matches.length >= 1);
    for (let i = 1; i < body.matches.length; i += 1) {
      assert.ok(body.matches[i - 1].finalMatchScore >= body.matches[i].finalMatchScore);
    }
    const first = body.matches[0];
    assert.ok(first.produceId && first.farmerName);
    assert.equal(first.scoreBreakdown.quantity.max, 30);
    assert.equal(first.scoreBreakdown.quality.max, 25);
    assert.equal(first.scoreBreakdown.location.max, 20);
    assert.equal(first.scoreBreakdown.delivery.max, 15);
    assert.equal(first.scoreBreakdown.price.max, 10);
  });
});

test('existing produce matching and not-found behavior are preserved', async () => {
  await withServer(async (baseUrl) => {
    const produceRes = await fetch(`${baseUrl}/api/matching/produce/prod_1`);
    assert.equal(produceRes.status, 200);
    const produceBody = await produceRes.json();
    assert.equal(produceBody.success, true);
    assert.equal(produceBody.produce.id, 'prod_1');
    assert.ok(Array.isArray(produceBody.matches));

    const missingReq = await fetch(`${baseUrl}/api/matching/requirement/req_does_not_exist`);
    assert.equal(missingReq.status, 404);
    assert.deepEqual(await missingReq.json(), { error: 'Requirement not found' });

    const missingProduce = await fetch(`${baseUrl}/api/matching/produce/prod_does_not_exist`);
    assert.equal(missingProduce.status, 404);
    assert.deepEqual(await missingProduce.json(), { error: 'Produce listing not found' });
  });
});
