const test = require('node:test');
const assert = require('node:assert/strict');
const { createVoiceService, mapProviderError } = require('../services/voice/voiceService');
const { analyzeTranscript } = require('../services/voice/voiceTranscriptAnalysis');
const { VoiceValidationError, VoiceServiceError } = require('../services/voice/voiceErrors');
const { LANGUAGE_DEFINITIONS, SUPPORTED_LANGUAGE_CODES } = require('../services/voice/voiceLanguages');

function wavBuffer(seconds = 1, sampleRate = 8000) {
  const dataSize = Math.round(seconds * sampleRate * 2);
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

function makeService(overrides = {}) {
  const sttCalls = [];
  const ttsCalls = [];
  const sttProvider = overrides.sttProvider || {
    transcribe: async (args) => {
      sttCalls.push(args);
      return { transcript: 'Show my produce', rawDetectedLanguage: 'en-IN', provider: 'mock-stt' };
    }
  };
  const ttsProvider = overrides.ttsProvider || {
    synthesize: async (args) => {
      ttsCalls.push(args);
      return { audioBuffer: Buffer.from('ID3mock-audio'), contentType: 'audio/mpeg', voice: 'mock-voice', provider: 'mock-tts' };
    }
  };
  const service = createVoiceService({
    sttProvider,
    ttsProvider,
    getLimits: overrides.getLimits,
    parseAudioMetadata: overrides.parseAudioMetadata,
    logger: { error: () => {} }
  });
  return { service, sttCalls, ttsCalls };
}

test('STT supports all seven languages with locale hints and exposes no confidence score', async () => {
  for (const code of SUPPORTED_LANGUAGE_CODES) {
    const def = LANGUAGE_DEFINITIONS[code];
    const calls = [];
    const { service } = makeService({
      sttProvider: {
        transcribe: async (args) => {
          calls.push(args);
          // A high/low provider score must not be used as calibrated confidence.
          return {
            transcript: def.sampleText,
            rawDetectedLanguage: def.locale,
            providerConfidence: code === 'en' ? 0.01 : 0.99,
            provider: 'mock-stt'
          };
        }
      }
    });
    const result = await service.transcribe({
      audioBuffer: wavBuffer(1),
      mimeType: 'audio/wav',
      size: wavBuffer(1).length,
      language: code
    });
    assert.equal(calls[0].languageHint, code);
    assert.equal(result.requestedLanguage, code);
    assert.equal(result.language, code);
    assert.equal(result.detectedLanguage, code);
    assert.equal(result.transcript, def.sampleText);
    assert.equal(result.mixedLanguage, false);
    assert.equal(result.needsClarification, false);
    assert.equal(Object.hasOwn(result, 'confidence'), false);
    assert.equal(Object.hasOwn(result, 'providerConfidence'), false);
    assert.equal(result.provider, 'mock-stt');
  }
});

test('auto-detection maps all seven provider locales to supported language codes', async () => {
  for (const code of SUPPORTED_LANGUAGE_CODES) {
    const def = LANGUAGE_DEFINITIONS[code];
    const { service } = makeService({
      sttProvider: {
        transcribe: async () => ({
          transcript: def.sampleText,
          rawDetectedLanguage: def.locale,
          provider: 'mock-stt'
        })
      }
    });
    const result = await service.transcribe({
      audioBuffer: wavBuffer(1),
      mimeType: 'audio/wav',
      language: 'auto'
    });
    assert.equal(result.requestedLanguage, 'auto');
    assert.equal(result.detectedLanguage, code);
    assert.equal(result.language, code);
    assert.equal(result.needsClarification, false, code);
    assert.equal(result.mixedLanguage, false, code);
  }
});

test('mixed-language conversations are detected without guaranteeing perfect detection', async () => {
  const cases = [
    ['te-IN', 'టమాటో price ఎంత undi?', 'te', ['te', 'en']],
    ['hi-IN', 'मेरा order status क्या है?', 'hi', ['hi', 'en']],
    ['mr-IN', 'माझी order कधी येईल?', 'mr', ['mr', 'en']],
    ['ta-IN', 'tomato price என்ன?', 'ta', ['ta', 'en']],
    ['ml-IN', 'എന്റെ order status എന്താണ്?', 'ml', ['ml', 'en']],
    ['kn-IN', 'ನನ್ನ order status ಏನು?', 'kn', ['kn', 'en']]
  ];
  for (const [rawDetected, transcript, expectedLanguage, expectedParts] of cases) {
    const result = await makeService({
      sttProvider: {
        transcribe: async () => ({ transcript, rawDetectedLanguage: rawDetected, provider: 'mock-stt' })
      }
    }).service.transcribe({ audioBuffer: wavBuffer(1), mimeType: 'audio/wav', language: 'auto' });
    assert.equal(result.language, expectedLanguage);
    assert.equal(result.mixedLanguage, true, transcript);
    assert.equal(result.needsClarification, false, transcript);
    for (const part of expectedParts) {
      assert.ok(result.mixedLanguages.includes(part), `${transcript} -> ${JSON.stringify(result.mixedLanguages)}`);
    }
  }
});

test('clarification uses reliable signals only', async () => {
  const base = { requestedLanguage: 'auto' };
  assert.equal(analyzeTranscript({ ...base, transcript: '', detectedLanguage: 'te-IN' }).clarificationReason, 'unclear_transcript');
  assert.equal(analyzeTranscript({ ...base, transcript: '…', detectedLanguage: 'te-IN' }).clarificationReason, 'unclear_transcript');
  assert.equal(analyzeTranscript({ ...base, transcript: 'నమస్కారం', detectedLanguage: '' }).clarificationReason, 'language_not_detected');
  assert.equal(analyzeTranscript({ ...base, transcript: 'নমস্কার', detectedLanguage: 'bn-IN' }).clarificationReason, 'unsupported_language');
  assert.equal(analyzeTranscript({ ...base, transcript: 'నమస్కారం మీరు ఎలా ఉన్నారు', detectedLanguage: 'hi-IN' }).clarificationReason, 'language_mismatch');

  // A valid transcript is not downgraded because an uncalibrated provider
  // score happens to be low.
  const valid = analyzeTranscript({ ...base, transcript: 'టమోటా ధర ఎంత?', detectedLanguage: 'te-IN' });
  assert.equal(valid.needsClarification, false);
  assert.equal(valid.language, 'te');
});

test('TTS supports all seven languages and validates text/language', async () => {
  const { service, ttsCalls } = makeService();
  for (const code of SUPPORTED_LANGUAGE_CODES) {
    const result = await service.synthesize({ text: LANGUAGE_DEFINITIONS[code].sampleText, language: code });
    assert.equal(result.language, code);
    assert.equal(result.contentType, 'audio/mpeg');
    assert.ok(result.audioBuffer.length > 0);
  }
  assert.equal(ttsCalls.length, SUPPORTED_LANGUAGE_CODES.length);

  await assert.rejects(() => service.synthesize({ text: '   ', language: 'en' }), (err) => (
    err instanceof VoiceValidationError && err.code === 'VOICE_TEXT_REQUIRED'
  ));
  await assert.rejects(() => service.synthesize({ text: 'a'.repeat(2001), language: 'en' }), (err) => (
    err instanceof VoiceValidationError && err.code === 'VOICE_TEXT_TOO_LONG' && err.statusCode === 413
  ));
  await assert.rejects(() => service.synthesize({ text: 'hello', language: 'auto' }), (err) => (
    err instanceof VoiceValidationError && err.code === 'VOICE_INVALID_LANGUAGE'
  ));
  await assert.rejects(() => service.synthesize({ text: 'hello', language: 'fr' }), (err) => (
    err instanceof VoiceValidationError && err.code === 'VOICE_INVALID_LANGUAGE'
  ));
});

test('audio validation rejects missing, unsupported, corrupt, oversized and too-long recordings', async () => {
  const { service } = makeService();
  await assert.rejects(
    () => service.transcribe({ audioBuffer: Buffer.alloc(0), mimeType: 'audio/wav' }),
    (err) => err instanceof VoiceValidationError && err.code === 'VOICE_AUDIO_REQUIRED'
  );
  await assert.rejects(
    () => service.transcribe({ audioBuffer: wavBuffer(1), mimeType: 'application/pdf' }),
    (err) => err instanceof VoiceValidationError && err.code === 'VOICE_UNSUPPORTED_AUDIO_TYPE' && err.statusCode === 415
  );
  await assert.rejects(
    () => service.transcribe({ audioBuffer: Buffer.from('not audio bytes'), mimeType: 'audio/wav' }),
    (err) => err instanceof VoiceValidationError && err.code === 'VOICE_INVALID_AUDIO'
  );
  const shortLimits = () => ({
    maxAudioBytes: 500,
    maxDurationSeconds: 1,
    maxTextChars: 2000,
    maxTtsAudioBytes: 1024 * 1024
  });
  const limited = makeService({ getLimits: shortLimits }).service;
  await assert.rejects(
    () => limited.transcribe({ audioBuffer: wavBuffer(1), mimeType: 'audio/wav' }),
    (err) => err instanceof VoiceValidationError && err.code === 'VOICE_AUDIO_TOO_LARGE' && err.statusCode === 413
  );

  const longAudio = wavBuffer(2);
  const durationLimited = makeService({ getLimits: () => ({
    maxAudioBytes: 1024 * 1024,
    maxDurationSeconds: 1,
    maxTextChars: 2000,
    maxTtsAudioBytes: 1024 * 1024
  }) }).service;
  await assert.rejects(
    () => durationLimited.transcribe({ audioBuffer: longAudio, mimeType: 'audio/wav' }),
    (err) => err instanceof VoiceValidationError && err.code === 'VOICE_AUDIO_TOO_LONG' && err.statusCode === 413
  );

  const invalidLanguage = makeService().service;
  await assert.rejects(
    () => invalidLanguage.transcribe({ audioBuffer: wavBuffer(1), mimeType: 'audio/wav', language: 'fr' }),
    (err) => err instanceof VoiceValidationError && err.code === 'VOICE_INVALID_LANGUAGE'
  );
});

test('temporary STT audio buffer is cleared after processing', async () => {
  const { service } = makeService();
  const buffer = wavBuffer(1);
  assert.ok(buffer.some((byte) => byte !== 0));
  await service.transcribe({ audioBuffer: buffer, mimeType: 'audio/wav', language: 'en' });
  assert.ok(buffer.every((byte) => byte === 0));
});

test('provider errors map to safe client errors without leaking upstream details', () => {
  const timeout = mapProviderError(Object.assign(new Error('secret upstream timeout'), { name: 'VoiceTimeoutError' }));
  assert.equal(timeout.statusCode, 504);
  assert.equal(timeout.code, 'VOICE_TIMEOUT');
  assert.ok(!timeout.message.includes('secret'));

  const auth = mapProviderError(Object.assign(new Error('PERMISSION_DENIED key=secret'), { code: 7 }));
  assert.equal(auth.statusCode, 503);
  assert.equal(auth.code, 'VOICE_PROVIDER_CONFIG_ERROR');
  assert.ok(!auth.message.includes('secret'));
  assert.ok(!auth.message.includes('key='));

  const quota = mapProviderError(Object.assign(new Error('RESOURCE_EXHAUSTED'), { code: 8 }));
  assert.equal(quota.statusCode, 503);
  assert.equal(quota.code, 'VOICE_PROVIDER_RATE_LIMITED');

  const unavailable = mapProviderError(Object.assign(new Error('UNAVAILABLE'), { code: 14 }));
  assert.equal(unavailable.statusCode, 503);
  assert.equal(unavailable.code, 'VOICE_PROVIDER_UNAVAILABLE');

  const configured = mapProviderError(new VoiceServiceError('Voice transcription is not configured on this server.', 503, 'VOICE_NOT_CONFIGURED'));
  assert.equal(configured.code, 'VOICE_NOT_CONFIGURED');
});

test('STT provider errors are mapped through the voice service', async () => {
  const { service } = makeService({
    sttProvider: {
      transcribe: async () => {
        throw Object.assign(new Error('UNAUTHENTICATED secret-token'), { code: 16 });
      }
    }
  });
  await assert.rejects(
    () => service.transcribe({ audioBuffer: wavBuffer(1), mimeType: 'audio/wav' }),
    (err) => {
      assert.ok(err instanceof VoiceServiceError);
      assert.equal(err.statusCode, 503);
      assert.equal(err.code, 'VOICE_PROVIDER_CONFIG_ERROR');
      assert.ok(!err.message.includes('secret-token'));
      return true;
    }
  );
});

test('TTS provider errors are mapped through the voice service', async () => {
  const { service } = makeService({
    ttsProvider: {
      synthesize: async () => {
        throw Object.assign(new Error('429 quota exceeded'), { status: 429 });
      }
    }
  });
  await assert.rejects(
    () => service.synthesize({ text: 'Hello', language: 'en' }),
    (err) => err instanceof VoiceServiceError && err.code === 'VOICE_PROVIDER_RATE_LIMITED'
  );
});
