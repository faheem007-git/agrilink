// Google Cloud Text-to-Speech provider (Chirp 3 HD).
// All credentials and voice selection stay server-side.
const path = require('path');
const { getLanguageConfig, getTtsVoiceForLanguage, isSupportedLanguage } = require('./voiceLanguages');
const { VoiceServiceError } = require('./voiceErrors');

function envInt(name, fallback, min, max, env = process.env) {
  const parsed = parseInt(env[name], 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function readTtsConfig(env = process.env) {
  return {
    projectId: (env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT || '').trim(),
    location: (env.GOOGLE_CLOUD_LOCATION || 'asia-southeast1').trim(),
    credentialsPath: (env.GOOGLE_APPLICATION_CREDENTIALS || '').trim(),
    timeoutMs: envInt('VOICE_PROVIDER_TIMEOUT_MS', 20000, 3000, 60000, env),
    speakingRate: (() => {
      const parsed = parseFloat(env.VOICE_TTS_SPEAKING_RATE);
      if (!Number.isFinite(parsed)) return 1.0;
      return Math.min(2.0, Math.max(0.5, parsed));
    })()
  };
}

let defaultClient = null;
let defaultClientKey = null;

function createTtsClient(config) {
  const { TextToSpeechClient } = require('@google-cloud/text-to-speech');
  const endpoint = config.location && config.location !== 'global'
    ? `${config.location}-texttospeech.googleapis.com`
    : 'texttospeech.googleapis.com';
  const options = { apiEndpoint: endpoint };
  if (config.credentialsPath) {
    options.keyFilename = path.resolve(config.credentialsPath);
  }
  return new TextToSpeechClient(options);
}

function getDefaultClient(config) {
  const key = `${config.location}|${config.credentialsPath}`;
  if (!defaultClient || defaultClientKey !== key) {
    defaultClient = createTtsClient(config);
    defaultClientKey = key;
  }
  return defaultClient;
}

function withTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error('Voice provider request timed out');
      err.name = 'VoiceTimeoutError';
      err.code = 'VOICE_TIMEOUT';
      reject(err);
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function createGoogleTtsProvider(options = {}) {
  const getConfig = options.getConfig || (() => readTtsConfig());
  const getClient = options.getClient || ((config) => getDefaultClient(config));
  const getVoice = options.getVoice || ((language) => getTtsVoiceForLanguage(language));

  async function synthesize({ text, language }) {
    if (!isSupportedLanguage(language)) {
      throw new VoiceServiceError('Unsupported synthesis language.', 400, 'VOICE_INVALID_LANGUAGE');
    }
    const config = getConfig();
    if (!config.projectId && !config.credentialsPath) {
      throw new VoiceServiceError(
        'Voice audio is not configured on this server. Contact the administrator.',
        503,
        'VOICE_NOT_CONFIGURED'
      );
    }
    const client = getClient(config);
    if (!client || typeof client.synthesizeSpeech !== 'function') {
      throw new VoiceServiceError(
        'Voice audio is not available right now.',
        503,
        'VOICE_NOT_CONFIGURED'
      );
    }

    const languageConfig = getLanguageConfig(language);
    const voiceName = getVoice(language);
    if (!voiceName) {
      throw new VoiceServiceError(
        'Voice synthesis is not configured for that language.',
        503,
        'VOICE_NOT_CONFIGURED'
      );
    }

    const request = {
      input: { text },
      voice: {
        languageCode: languageConfig.locale,
        name: voiceName
      },
      audioConfig: {
        audioEncoding: 'MP3',
        speakingRate: config.speakingRate,
        pitch: 0
      }
    };

    const [response] = await withTimeout(client.synthesizeSpeech(request), config.timeoutMs);
    const audioContent = response && response.audioContent;
    if (!audioContent || audioContent.length === 0) {
      throw new VoiceServiceError(
        'The voice provider returned an empty audio response. Please try again.',
        502,
        'VOICE_PROVIDER_EMPTY_AUDIO'
      );
    }

    return {
      audioBuffer: Buffer.isBuffer(audioContent) ? audioContent : Buffer.from(audioContent),
      contentType: 'audio/mpeg',
      language,
      voice: voiceName,
      locale: languageConfig.locale,
      provider: 'google-tts'
    };
  }

  return { synthesize };
}

module.exports = { createGoogleTtsProvider, readTtsConfig };
