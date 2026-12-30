const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createVoiceRateLimiter } = require('../middleware/voiceRateLimit');

test('voice rate limiter enforces per-user limits and returns safe 429 responses', async () => {
  const app = express();
  app.use((req, res, next) => {
    req.user = { id: req.headers['x-test-user'] || 'usr_default', role: 'farmer' };
    next();
  });
  app.post(
    '/limited',
    createVoiceRateLimiter({ limit: 2, windowMs: 60000, bucket: 'stt', code: 'VOICE_STT_RATE_LIMITED' }),
    (req, res) => res.json({ success: true })
  );

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function call(user) {
    const res = await fetch(`${baseUrl}/limited`, { method: 'POST', headers: { 'x-test-user': user } });
    return { status: res.status, body: await res.json(), headers: res.headers };
  }

  try {
    assert.equal((await call('usr_f1')).status, 200);
    assert.equal((await call('usr_f1')).status, 200);
    const limited = await call('usr_f1');
    assert.equal(limited.status, 429);
    assert.equal(limited.body.code, 'VOICE_STT_RATE_LIMITED');
    assert.match(limited.body.error, /Too many voice transcription requests/i);
    assert.equal(typeof limited.body.retryAfterSeconds, 'number');
    assert.ok(limited.headers.get('retry-after'));
    // Different authenticated users have independent quotas.
    assert.equal((await call('usr_b1')).status, 200);
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
  }
});
