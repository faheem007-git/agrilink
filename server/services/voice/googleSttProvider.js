// Google Cloud Speech-to-Text V2 provider (Chirp 3).
// Credentials and project/location configuration stay server-side.
const path = require('path');
const { getLanguageConfig } = require('./voiceLanguages');
const { VoiceServiceError } = require('./voiceErrors');

function envInt(name, fallback, min, max, env = process.env) {
  const parsed = parseInt(env[name], 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function readConfig(env = process.env) {
  return {
    projectId: (env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT || '').trim(),
    location: (env.GOOGLE_CLOUD_LOCATION || 'asia-southeast1').trim(),
    model: (env.VOICE_STT_MODEL || 'chirp_3').trim() || 'chirp_3',
    credentialsPath: (env.GOOGLE_APPLICATION_CREDENTIALS || '').trim(),
    timeoutMs: envInt('VOICE_PROVIDER_TIMEOUT_MS', 20000, 3000, 60000, env)
  };
}

let defaultClient = null;
let defaultClientKey = null;

function createSpeechClient(config) {
  // Required lazily so unit tests never load credentials or perform network I/O.
  const { SpeechClient } = require('@google-cloud/speech').v2;
  const endpoint = config.location && config.location !== 'global'
    ? `${config.location}-speech.googleapis.com`
    : 'speech.googleapis.com';
  const options = { apiEndpoint: endpoint };
  if (config.credentialsPath) {
    options.keyFilename = path.resolve(config.credentialsPath);
  }
  return new SpeechClient(options);
}

function getDefaultClient(config) {
  const key = `${config.location}|${config.credentialsPath}`;
  if (!defaultClient || defaultClientKey !== key) {
    defaultClient = createSpeechClient(config);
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

function createGoogleSttProvider(options = {}) {
  const getConfig = options.getConfig || (() => readConfig());
  const getClient = options.getClient || ((config) => getDefaultClient(config));

  async function transcribe({ audioBuffer, languageHint = 'auto' }) {
    const config = getConfig();
    if (!config.projectId) {
      throw new VoiceServiceError(
        'Voice transcription is not configured on this server. Contact the administrator.',
        503,
        'VOICE_NOT_CONFIGURED'
      );
    }
    // Application Default Credentials (for example on Cloud Run / GCE) may
    // still be available when GOOGLE_APPLICATION_CREDENTIALS is not set, so we
    // only require GOOGLE_CLOUD_PROJECT here instead of forcing a key file.
    const client = getClient(config);
    if (!client || typeof client.recognize !== 'function') {
      throw new VoiceServiceError(
        'Voice transcription is not available right now.',
        503,
        'VOICE_NOT_CONFIGURED'
      );
    }

    const locale = languageHint === 'auto'
      ? 'auto'
      : (getLanguageConfig(languageHint)?.locale || 'auto');

    const recognizer = `projects/${config.projectId}/locations/${config.location}/recognizers/_`;
    const request = {
      recognizer,
      config: {
        autoDecodingConfig: {},
        languageCodes: [locale],
        model: config.model
      },
      content: audioBuffer
    };

    const [response] = await withTimeout(client.recognize(request), config.timeoutMs);
    const results = Array.isArray(response && response.results) ? response.results : [];
    const alternatives = [];
    let transcript = '';
    let rawDetectedLanguage = '';

    for (const result of results) {
      const resultAlternatives = Array.isArray(result && result.alternatives) ? result.alternatives : [];
      if (!transcript && resultAlternatives[0] && typeof resultAlternatives[0].transcript === 'string') {
        transcript = resultAlternatives[0].transcript;
      }
      if (!rawDetectedLanguage && result && typeof result.languageCode === 'string') {
        rawDetectedLanguage = result.languageCode;
      }
      for (const alt of resultAlternatives) {
        if (alt && typeof alt.transcript === 'string') {
          const text = alt.transcript.trim();
          if (text && !alternatives.includes(text)) alternatives.push(text);
        }
      }
    }

    // Longer utterances can be split into multiple result segments.
    if (results.length > 1) {
      const parts = results
        .map((r) => (r && r.alternatives && r.alternatives[0] && r.alternatives[0].transcript) || '')
        .map((part) => part.trim())
        .filter(Boolean);
      if (parts.length > 0) transcript = parts.join(' ');
    }

    return {
      transcript: transcript.trim(),
      rawDetectedLanguage: rawDetectedLanguage.trim(),
      alternatives: alternatives.slice(0, 3),
      provider: 'google-stt'
    };
  }

  return { transcribe };
}

module.exports = { createGoogleSttProvider, readConfig };
