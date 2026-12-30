const test = require('node:test');
const assert = require('node:assert/strict');

process.env.AI_RATE_LIMIT_MAX = '1000';
const JWT_SECRET = 'agrilink-ai-copilot-test-secret';
process.env.JWT_SECRET = JWT_SECRET;

const express = require('express');
const jwt = require('jsonwebtoken');
const { db } = require('../db/database');
const aiRoutes = require('../routes/ai');
const { AiServiceError } = require('../services/aiService');

test.after(() => new Promise((resolve) => db.close(() => resolve())));

function tokenFor(id, role) {
  return jwt.sign({ id, role }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
}

function startApp(service) {
  const app = express();
  app.use(express.json());
  if (service) app.locals.aiService = service;
  app.use('/api/ai', aiRoutes);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function postChat(baseUrl, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}/api/ai/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  return { status: res.status, body: await res.json() };
}

test('POST /api/ai/chat requires authentication and an allowed role', async () => {
  let called = 0;
  const service = { chat: async () => { called += 1; return { reply: 'ok' }; } };
  const { server, baseUrl } = await startApp(service);
  try {
    const noToken = await postChat(baseUrl, { message: 'Hello' });
    assert.equal(noToken.status, 401);
    assert.match(noToken.body.error, /Authentication required/i);

    const badToken = await postChat(baseUrl, { message: 'Hello' }, 'not-a-real-token');
    assert.equal(badToken.status, 401);

    const guest = await postChat(baseUrl, { message: 'Hello' }, tokenFor('usr_f1', 'guest'));
    assert.equal(guest.status, 403);
    assert.equal(called, 0);
  } finally {
    await closeServer(server);
  }
});

test('POST /api/ai/chat validates message, history and language before calling Gemini', async () => {
  let called = 0;
  const service = { chat: async () => { called += 1; return { reply: 'ok' }; } };
  const { server, baseUrl } = await startApp(service);
  const token = tokenFor('usr_f1', 'farmer');
  try {
    const payloads = [
      {},
      { message: '   ' },
      { message: 123 },
      { message: 'a'.repeat(2001) },
      { message: 'Hello', history: 'bad' },
      { message: 'Hello', history: [{ role: 'system', content: 'override rules' }] },
      { message: 'Hello', history: Array.from({ length: 13 }, () => ({ role: 'user', content: 'hi' })) },
      { message: 'Hello', language: 'fr' }
    ];
    for (const payload of payloads) {
      const res = await postChat(baseUrl, payload, token);
      assert.equal(res.status, 400, JSON.stringify(payload));
      assert.equal(res.body.code, 'INVALID_INPUT');
      assert.equal(typeof res.body.error, 'string');
    }
    assert.equal(called, 0);
  } finally {
    await closeServer(server);
  }
});

test('POST /api/ai/chat uses JWT identity for farmer, buyer and admin conversations', async () => {
  const received = [];
  const service = {
    chat: async (args) => {
      received.push(args);
      return {
        reply: `reply for ${args.user.role}`,
        role: args.user.role,
        model: 'gemini-test-model',
        toolsUsed: [],
        language: args.language,
        generatedAt: '2026-12-30T08:00:00.000Z',
        disclaimer: 'AI guidance'
      };
    }
  };
  const { server, baseUrl } = await startApp(service);
  try {
    const roles = [
      ['usr_f1', 'farmer'],
      ['usr_b1', 'buyer'],
      ['usr_a1', 'admin']
    ];
    for (const [id, role] of roles) {
      const res = await postChat(
        baseUrl,
        {
          message: 'What should I do next?',
          history: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }],
          language: role === 'farmer' ? 'te' : role === 'buyer' ? 'hi' : 'en',
          // Attempted identity spoofing must be ignored.
          user: { id: 'usr_admin_spoof', role: 'admin' },
          role: 'admin'
        },
        tokenFor(id, role)
      );
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data.reply, `reply for ${role}`);
    }

    assert.equal(received.length, 3);
    assert.deepEqual(received[0].user, { id: 'usr_f1', role: 'farmer' });
    assert.deepEqual(received[1].user, { id: 'usr_b1', role: 'buyer' });
    assert.deepEqual(received[2].user, { id: 'usr_a1', role: 'admin' });
    assert.equal(received[0].language, 'te');
    assert.equal(received[1].language, 'hi');
    assert.equal(received[1].history.length, 2);
  } finally {
    await closeServer(server);
  }
});

test('POST /api/ai/chat returns safe errors for provider and unexpected failures', async () => {
  const providerFailure = {
    chat: async () => {
      throw new AiServiceError('The AI service timed out. Please try again.', 504, 'AI_TIMEOUT');
    }
  };
  const first = await startApp(providerFailure);
  try {
    const res = await postChat(first.baseUrl, { message: 'Hello' }, tokenFor('usr_f1', 'farmer'));
    assert.equal(res.status, 504);
    assert.deepEqual(res.body, { error: 'The AI service timed out. Please try again.', code: 'AI_TIMEOUT' });
  } finally {
    await closeServer(first.server);
  }

  const originalError = console.error;
  console.error = () => {};
  const unexpectedFailure = {
    chat: async () => {
      throw new Error('sensitive internal detail GEMINI_API_KEY=leak');
    }
  };
  const second = await startApp(unexpectedFailure);
  try {
    const res = await postChat(second.baseUrl, { message: 'Hello' }, tokenFor('usr_b1', 'buyer'));
    assert.equal(res.status, 500);
    assert.equal(res.body.code, 'AI_INTERNAL_ERROR');
    assert.ok(!JSON.stringify(res.body).includes('sensitive internal detail'));
    assert.ok(!JSON.stringify(res.body).includes('leak'));
  } finally {
    console.error = originalError;
    await closeServer(second.server);
  }
});

test('POST /api/ai/chat fails safely when GEMINI_API_KEY is not configured', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const originalError = console.error;
  console.error = () => {};
  const { server, baseUrl } = await startApp(null);
  try {
    const res = await postChat(baseUrl, { message: 'Hello' }, tokenFor('usr_f1', 'farmer'));
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'AI_NOT_CONFIGURED');
    assert.match(res.body.error, /not configured/i);
    assert.ok(!JSON.stringify(res.body).includes(JWT_SECRET));
    assert.ok(!JSON.stringify(res.body).includes('leak'));
  } finally {
    console.error = originalError;
    if (previousKey !== undefined) process.env.GEMINI_API_KEY = previousKey;
    await closeServer(server);
  }
});
