const test = require('node:test');
const assert = require('node:assert/strict');
const { createGoogleSttProvider, readConfig } = require('../services/voice/googleSttProvider');
const { createGoogleTtsProvider, readTtsConfig } = require('../services/voice/googleTtsProvider');
const {
  LANGUAGE_DEFINITIONS,
  SUPPORTED_LANGUAGE_CODES,
  getTtsVoiceForLanguage,
  normalizeRequestedLanguage,
  normalizeLanguageCode
} = require('../services/voice/voiceLanguages');
const { VoiceServiceError } = require('../services/voice/voiceErrors');

test('language helpers support all seven codes, auto mode and conservative TTS voice overrides', () => {
  assert.deepEqual(SUPPORTED_LANGUAGE_CODES, ['en', 'hi', 'te', 'ta', 'mr', 'ml', 'kn']);
  assert.equal(normalizeRequestedLanguage('auto'), 'auto');
  assert.equal(normalizeRequestedLanguage('', { fallback: 'en' }), 'en');
  assert.equal(normalizeLanguageCode('te-IN'), 'te');
  assert.equal(normalizeLanguageCode('hi_IN'), 'hi');
  assert.equal(normalizeLanguageCode('fr'), null);
  assert.equal(normalizeRequestedLanguage('auto', { allowAuto: false }), null);

  for (const code of SUPPORTED_LANGUAGE_CODES) {
    const def = LANGUAGE_DEFINITIONS[code];
    assert.equal(def.locale, `${code}-IN`);
    assert.match(getTtsVoiceForLanguage(code, {}), new RegExp(`^${code}-IN-Chirp3-HD-[A-Za-z]+$`));
  }
  assert.equal(
    getTtsVoiceForLanguage('te', { VOICE_TTS_VOICE_TE: 'te-IN-Chirp3-HD-Kore' }),
    'te-IN-Chirp3-HD-Kore'
  );
  // Malformed overrides are ignored rather than passed through to the provider.
  assert.equal(
    getTtsVoiceForLanguage('te', { VOICE_TTS_VOICE_TE: 'evil;drop table' }),
    LANGUAGE_DEFINITIONS.te.defaultVoice
  );
});

test('Google STT provider builds Chirp 3 V2 requests with manual locale and automatic detection', async () => {
  const requests = [];
  const provider = createGoogleSttProvider({
    getConfig: () => ({
      projectId: 'agrilink-test',
      location: 'asia-southeast1',
      model: 'chirp_3',
      credentialsPath: '',
      timeoutMs: 5000
    }),
    getClient: () => ({
      recognize: async (request) => {
        requests.push(request);
        return [{
          results: [
            { languageCode: 'te-IN', alternatives: [{ transcript: 'టమోటా ధర' }] },
            { languageCode: 'te-IN', alternatives: [{ transcript: 'ఎంత?' }, { transcript: 'ఎంత' }] }
          ]
        }];
      }
    })
  });

  const audio = Buffer.from('fake-webm-audio');
  const manual = await provider.transcribe({ audioBuffer: audio, mimeType: 'audio/webm', languageHint: 'te' });
  assert.equal(requests[0].recognizer, 'projects/agrilink-test/locations/asia-southeast1/recognizers/_');
  assert.equal(requests[0].config.model, 'chirp_3');
  assert.deepEqual(requests[0].config.languageCodes, ['te-IN']);
  assert.deepEqual(requests[0].config.autoDecodingConfig, {});
  assert.equal(requests[0].content, audio);
  assert.equal(manual.transcript, 'టమోటా ధర ఎంత?');
  assert.equal(manual.rawDetectedLanguage, 'te-IN');
  assert.equal(manual.provider, 'google-stt');
  assert.equal(Object.hasOwn(manual, 'confidence'), false);

  const auto = await provider.transcribe({ audioBuffer: audio, mimeType: 'audio/webm', languageHint: 'auto' });
  assert.deepEqual(requests[1].config.languageCodes, ['auto']);
  assert.equal(auto.transcript, 'టమోటా ధర ఎంత?');
});

test('Google STT provider reports safe 503 VOICE_NOT_CONFIGURED when no project is configured', async () => {
  let clientCreated = false;
  const provider = createGoogleSttProvider({
    getConfig: () => ({
      projectId: '',
      location: 'asia-southeast1',
      model: 'chirp_3',
      credentialsPath: '',
      timeoutMs: 5000
    }),
    getClient: () => {
      clientCreated = true;
      return { recognize: async () => [{}] };
    }
  });

  await assert.rejects(
    () => provider.transcribe({ audioBuffer: Buffer.from('abc'), mimeType: 'audio/webm', languageHint: 'auto' }),
    (err) => {
      assert.ok(err instanceof VoiceServiceError);
      assert.equal(err.statusCode, 503);
      assert.equal(err.code, 'VOICE_NOT_CONFIGURED');
      return true;
    }
  );
  assert.equal(clientCreated, false);
});

test('STT config reads project, location, model and timeout safely', () => {
  const config = readConfig({
    GOOGLE_CLOUD_PROJECT: ' proj ',
    GOOGLE_CLOUD_LOCATION: ' us ',
    VOICE_STT_MODEL: ' chirp_3 ',
    GOOGLE_APPLICATION_CREDENTIALS: ' C:\\keys\\voice.json ',
    VOICE_PROVIDER_TIMEOUT_MS: '999999'
  });
  assert.deepEqual(config, {
    projectId: 'proj',
    location: 'us',
    model: 'chirp_3',
    credentialsPath: 'C:\\keys\\voice.json',
    timeoutMs: 60000
  });
  const defaults = readConfig({});
  assert.equal(defaults.location, 'asia-southeast1');
  assert.equal(defaults.model, 'chirp_3');
  assert.equal(defaults.timeoutMs, 20000);
});

test('Google TTS provider requests Chirp 3 HD voices for all seven languages with MP3 output', async () => {
  const requests = [];
  const provider = createGoogleTtsProvider({
    getConfig: () => ({
      projectId: 'agrilink-test',
      location: 'asia-southeast1',
      credentialsPath: '',
      timeoutMs: 5000,
      speakingRate: 1.0
    }),
    getClient: () => ({
      synthesizeSpeech: async (request) => {
        requests.push(request);
        return [{ audioContent: Buffer.from('ID3mock-mp3-audio') }];
      }
    })
  });

  for (const code of SUPPORTED_LANGUAGE_CODES) {
    const def = LANGUAGE_DEFINITIONS[code];
    const result = await provider.synthesize({ text: def.sampleText, language: code });
    assert.equal(result.language, code);
    assert.equal(result.contentType, 'audio/mpeg');
    assert.equal(result.provider, 'google-tts');
    assert.ok(result.audioBuffer.length > 0);
  }

  assert.equal(requests.length, 7);
  for (let i = 0; i < SUPPORTED_LANGUAGE_CODES.length; i += 1) {
    const code = SUPPORTED_LANGUAGE_CODES[i];
    const def = LANGUAGE_DEFINITIONS[code];
    const request = requests[i];
    assert.equal(request.voice.languageCode, def.locale);
    assert.equal(request.voice.name, def.defaultVoice);
    assert.equal(request.audioConfig.audioEncoding, 'MP3');
    assert.equal(request.audioConfig.speakingRate, 1.0);
    assert.equal(request.input.text, def.sampleText);
  }
});

test('Google TTS provider validates language, empty audio and missing configuration safely', async () => {
  const provider = createGoogleTtsProvider({
    getConfig: () => ({
      projectId: 'agrilink-test',
      location: 'asia-southeast1',
      credentialsPath: '',
      timeoutMs: 5000,
      speakingRate: 1.0
    }),
    getClient: () => ({ synthesizeSpeech: async () => [{ audioContent: null }] })
  });

  await assert.rejects(
    () => provider.synthesize({ text: 'Hello', language: 'auto' }),
    (err) => err instanceof VoiceServiceError && err.statusCode === 400 && err.code === 'VOICE_INVALID_LANGUAGE'
  );
  await assert.rejects(
    () => provider.synthesize({ text: 'Hello', language: 'fr' }),
    (err) => err instanceof VoiceServiceError && err.statusCode === 400 && err.code === 'VOICE_INVALID_LANGUAGE'
  );
  await assert.rejects(
    () => provider.synthesize({ text: 'Hello', language: 'en' }),
    (err) => err instanceof VoiceServiceError && err.statusCode === 502 && err.code === 'VOICE_PROVIDER_EMPTY_AUDIO'
  );

  let clientCreated = false;
  const unconfigured = createGoogleTtsProvider({
    getConfig: () => ({
      projectId: '',
      location: 'asia-southeast1',
      credentialsPath: '',
      timeoutMs: 5000,
      speakingRate: 1.0
    }),
    getClient: () => {
      clientCreated = true;
      return {};
    }
  });
  await assert.rejects(
    () => unconfigured.synthesize({ text: 'Hello', language: 'en' }),
    (err) => err instanceof VoiceServiceError && err.statusCode === 503 && err.code === 'VOICE_NOT_CONFIGURED'
  );
  assert.equal(clientCreated, false);
});

test('TTS config clamps speaking rate and reads location/credentials', () => {
  const config = readTtsConfig({
    GOOGLE_CLOUD_PROJECT: ' proj ',
    GOOGLE_CLOUD_LOCATION: ' asia-southeast1 ',
    GOOGLE_APPLICATION_CREDENTIALS: ' C:\\keys\\tts.json ',
    VOICE_TTS_SPEAKING_RATE: '9',
    VOICE_PROVIDER_TIMEOUT_MS: '100'
  });
  assert.equal(config.projectId, 'proj');
  assert.equal(config.location, 'asia-southeast1');
  assert.equal(config.credentialsPath, 'C:\\keys\\tts.json');
  assert.equal(config.speakingRate, 2);
  assert.equal(config.timeoutMs, 3000);
  assert.equal(readTtsConfig({ VOICE_TTS_SPEAKING_RATE: '0.1' }).speakingRate, 0.5);
});
