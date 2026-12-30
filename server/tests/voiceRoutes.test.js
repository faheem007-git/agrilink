const test = require('node:test');
const assert = require('node:assert/strict');

process.env.VOICE_STT_RATE_LIMIT_MAX = '1000';
process.env.VOICE_TTS_RATE_LIMIT_MAX = '1000';
const JWT_SECRET = 'agrilink-voice-test-secret';
process.env.JWT_SECRET = JWT_SECRET;

const express = require('express');
const jwt = require('jsonwebtoken');
const voiceRoutes = require('../routes/voice');
const { VoiceValidationError, VoiceServiceError } = require('../services/voice/voiceErrors');

function tokenFor(id, role) {
  return jwt.sign({ id, role }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
}

function startApp(service) {
  const app = express();
  app.use(express.json());
  if (service) app.locals.voiceService = service;
  app.use('/api/voice', voiceRoutes);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function wavBlob() {
  const buffer = Buffer.alloc(44 + 16000);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + 16000, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(16000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(16000, 40);
  return new Blob([buffer], { type: 'audio/wav' });
}

async function postTranscribe(baseUrl, formData, token) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}/api/voice/transcribe`, { method: 'POST', headers, body: formData });
  return { status: res.status, body: await res.json(), headers: res.headers };
}

async function postSynthesize(baseUrl, payload, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}/api/voice/synthesize`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const contentType = res.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, body, headers: res.headers };
}

test('voice routes require authentication and an allowed role', async () => {
  let called = 0;
  const service = {
    transcribe: async () => { called += 1; return { transcript: 'ok' }; },
    synthesize: async () => { called += 1; return { audioBuffer: Buffer.from([1]), contentType: 'audio/mpeg' }; }
  };
  const { server, baseUrl } = await startApp(service);
  try {
    const form = new FormData();
    form.append('audio', wavBlob(), 'voice.wav');
    const noToken = await postTranscribe(baseUrl, form);
    assert.equal(noToken.status, 401);

    const guestForm = new FormData();
    guestForm.append('audio', wavBlob(), 'voice.wav');
    const guest = await postTranscribe(baseUrl, guestForm, tokenFor('usr_guest', 'guest'));
    assert.equal(guest.status, 403);

    const synthNoToken = await postSynthesize(baseUrl, { text: 'Hello', language: 'en' });
    assert.equal(synthNoToken.status, 401);
    const synthGuest = await postSynthesize(baseUrl, { text: 'Hello', language: 'en' }, tokenFor('usr_guest', 'guest'));
    assert.equal(synthGuest.status, 403);
    assert.equal(called, 0);
  } finally {
    await closeServer(server);
  }
});

test('POST /api/voice/transcribe forwards validated multipart audio and language to the service', async () => {
  const received = [];
  const service = {
    transcribe: async (args) => {
      received.push(args);
      return {
        transcript: 'టమోటా ధర ఎంత?',
        requestedLanguage: 'te',
        detectedLanguage: 'te',
        language: 'te',
        mixedLanguage: false,
        mixedLanguages: [],
        needsClarification: false,
        clarificationReason: null,
        provider: 'mock-stt'
      };
    }
  };
  const { server, baseUrl } = await startApp(service);
  try {
    const form = new FormData();
    form.append('audio', wavBlob(), 'voice.wav');
    form.append('language', 'te');
    form.append('durationMs', '1000');
    const res = await postTranscribe(baseUrl, form, tokenFor('usr_f1', 'farmer'));
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.transcript, 'టమోటా ధర ఎంత?');
    assert.equal(res.body.data.language, 'te');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(received.length, 1);
    assert.equal(received[0].language, 'te');
    assert.equal(received[0].mimeType, 'audio/wav');
    assert.equal(received[0].durationMs, '1000');
    assert.equal(received[0].audioBuffer.length, 16044);
  } finally {
    await closeServer(server);
  }
});

test('POST /api/voice/transcribe rejects a missing audio file before calling the service', async () => {
  let called = 0;
  const { server, baseUrl } = await startApp({ transcribe: async () => { called += 1; } });
  try {
    const form = new FormData();
    form.append('language', 'auto');
    const res = await postTranscribe(baseUrl, form, tokenFor('usr_f1', 'farmer'));
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VOICE_AUDIO_REQUIRED');
    assert.equal(called, 0);
  } finally {
    await closeServer(server);
  }
});

test('voice routes return safe validation, provider and unexpected errors', async () => {
  const cases = [
    [new VoiceValidationError('Unsupported audio format.', 415, 'VOICE_UNSUPPORTED_AUDIO_TYPE'), 415, 'VOICE_UNSUPPORTED_AUDIO_TYPE'],
    [new VoiceServiceError('Voice transcription is not configured on this server.', 503, 'VOICE_NOT_CONFIGURED'), 503, 'VOICE_NOT_CONFIGURED'],
    [new Error('internal secret database detail'), 500, 'VOICE_INTERNAL_ERROR']
  ];
  const originalError = console.error;
  console.error = () => {};
  try {
    for (const [failure, expectedStatus, expectedCode] of cases) {
      const { server, baseUrl } = await startApp({
        transcribe: async () => { throw failure; },
        synthesize: async () => { throw failure; }
      });
      try {
        const form = new FormData();
        form.append('audio', wavBlob(), 'voice.wav');
        const transcribe = await postTranscribe(baseUrl, form, tokenFor('usr_f1', 'farmer'));
        assert.equal(transcribe.status, expectedStatus);
        assert.equal(transcribe.body.code, expectedCode);
        assert.ok(!JSON.stringify(transcribe.body).includes('secret database'));

        const synth = await postSynthesize(baseUrl, { text: 'Hello', language: 'en' }, tokenFor('usr_f1', 'farmer'));
        assert.equal(synth.status, expectedStatus);
        assert.equal(synth.body.code, expectedCode);
      } finally {
        await closeServer(server);
      }
    }
  } finally {
    console.error = originalError;
  }
});

test('POST /api/voice/synthesize returns private no-store audio and validates the payload', async () => {
  const received = [];
  const service = {
    synthesize: async (args) => {
      received.push(args);
      return { audioBuffer: Buffer.from([0xFF, 0xF3, 0x01, 0x02]), contentType: 'audio/mpeg', language: args.language };
    }
  };
  const { server, baseUrl } = await startApp(service);
  try {
    const res = await postSynthesize(baseUrl, { text: 'నమస్కారం', language: 'te' }, tokenFor('usr_b1', 'buyer'));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'audio/mpeg');
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-voice-language'), 'te');
    assert.deepEqual(res.body, Buffer.from([0xFF, 0xF3, 0x01, 0x02]));
    assert.deepEqual(received[0], { text: 'నమస్కారం', language: 'te' });
  } finally {
    await closeServer(server);
  }
});

test('GET /api/voice/tts compatibility route uses the configured TTS service for all supported languages', async () => {
  const received = [];
  const service = {
    synthesize: async (args) => {
      received.push(args);
      return { audioBuffer: Buffer.from([0xFF, 0xF3]), contentType: 'audio/mpeg', language: args.language };
    }
  };
  const { server, baseUrl } = await startApp(service);
  try {
    const res = await fetch(`${baseUrl}/api/voice/tts?text=${encodeURIComponent('வணக்கம்')}&lang=ta`, {
      headers: { Authorization: `Bearer ${tokenFor('usr_a1', 'admin')}` }
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'audio/mpeg');
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(received[0], { text: 'வணக்கம்', language: 'ta' });
  } finally {
    await closeServer(server);
  }
});
