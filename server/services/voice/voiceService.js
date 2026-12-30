// Orchestration and validation for the AgriLink Voice Assistant.
// No audio is written to disk or persisted by this service.
const { parseBuffer } = require('music-metadata');
const {
  normalizeLanguageCode,
  normalizeRequestedLanguage,
  isSupportedLanguage
} = require('./voiceLanguages');
const { analyzeTranscript, cleanTranscript } = require('./voiceTranscriptAnalysis');
const { VoiceValidationError, VoiceServiceError } = require('./voiceErrors');
const { createGoogleSttProvider } = require('./googleSttProvider');
const { createGoogleTtsProvider } = require('./googleTtsProvider');

const DEFAULT_MAX_AUDIO_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_DURATION_SECONDS = 60;
const DEFAULT_MAX_TEXT_CHARS = 2000;
const DEFAULT_MAX_TTS_AUDIO_BYTES = 5 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a'
]);

function envInt(name, fallback, min, max) {
  const parsed = parseInt(process.env[name], 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function limits() {
  return {
    maxAudioBytes: envInt('VOICE_STT_MAX_BYTES', DEFAULT_MAX_AUDIO_BYTES, 1024, 25 * 1024 * 1024),
    maxDurationSeconds: envInt('VOICE_STT_MAX_DURATION_SECONDS', DEFAULT_MAX_DURATION_SECONDS, 1, 60),
    maxTextChars: envInt('VOICE_TTS_MAX_CHARS', DEFAULT_MAX_TEXT_CHARS, 1, 5000),
    maxTtsAudioBytes: envInt('VOICE_TTS_MAX_AUDIO_BYTES', DEFAULT_MAX_TTS_AUDIO_BYTES, 1024, 20 * 1024 * 1024)
  };
}

function normalizeMimeType(value) {
  if (typeof value !== 'string') return '';
  return value.split(';')[0].trim().toLowerCase();
}

function hasValidMagicBytes(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  const b = buffer;
  if (mimeType === 'audio/webm') {
    return b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3;
  }
  if (mimeType === 'audio/ogg') {
    return b.slice(0, 4).toString('ascii') === 'OggS';
  }
  if (mimeType === 'audio/wav' || mimeType === 'audio/x-wav' || mimeType === 'audio/wave') {
    return b.length >= 12 && b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WAVE';
  }
  if (mimeType === 'audio/mpeg' || mimeType === 'audio/mp3') {
    if (b.length >= 3 && b.slice(0, 3).toString('ascii') === 'ID3') return true;
    return b[0] === 0xFF && (b[1] & 0xE0) === 0xE0 && (b[1] & 0x06) !== 0;
  }
  if (mimeType === 'audio/mp4' || mimeType === 'audio/m4a' || mimeType === 'audio/x-m4a') {
    return b.length >= 8 && b.slice(4, 8).toString('ascii') === 'ftyp';
  }
  return false;
}

function mapProviderError(err) {
  if (err instanceof VoiceValidationError || err instanceof VoiceServiceError) return err;
  const message = String((err && err.message) || '');
  const lower = message.toLowerCase();
  const status = err && (err.status || err.statusCode || err.code);
  const code = typeof err?.code === 'string' ? err.code : '';
  const grpcCode = typeof err?.code === 'number' ? err.code : null;

  if (err && (err.name === 'VoiceTimeoutError' || err.name === 'AbortError' || code === 'VOICE_TIMEOUT'
    || lower.includes('timeout') || lower.includes('timed out') || lower.includes('deadline exceeded'))) {
    return new VoiceServiceError('The voice service timed out. Please try again.', 504, 'VOICE_TIMEOUT');
  }
  if (status === 429 || grpcCode === 8 || lower.includes('resource_exhausted') || lower.includes('quota')
    || lower.includes('rate limit')) {
    return new VoiceServiceError('The voice service is temporarily busy. Please try again shortly.', 503, 'VOICE_PROVIDER_RATE_LIMITED');
  }
  if (status === 401 || status === 403 || status === 404 || grpcCode === 7 || grpcCode === 16
    || lower.includes('permission_denied') || lower.includes('unauthenticated')
    || lower.includes('api key') || lower.includes('credentials')
    || lower.includes('api has not been used') || lower.includes('api is not enabled')
    || lower.includes('not configured') || lower.includes('billing')) {
    console.error('[Voice] provider configuration/auth error:', typeof status === 'number' || typeof status === 'string' ? status : (err && err.name) || 'unknown');
    return new VoiceServiceError('The voice service is not configured correctly on the server. Please contact the administrator.', 503, 'VOICE_PROVIDER_CONFIG_ERROR');
  }
  if (grpcCode === 3 || status === 400 || lower.includes('invalid_argument') || lower.includes('invalid argument')) {
    if (lower.includes('model') || lower.includes('language') || lower.includes('recognizer') || lower.includes('project') || lower.includes('location')) {
      console.error('[Voice] provider configuration error:', typeof status === 'number' ? status : 'invalid_argument');
      return new VoiceServiceError('The voice service is not configured correctly on the server. Please contact the administrator.', 503, 'VOICE_PROVIDER_CONFIG_ERROR');
    }
    return new VoiceValidationError('The audio could not be processed. Please record again or type your question.', 422, 'VOICE_INVALID_AUDIO');
  }
  if (status === 500 || status === 502 || status === 503 || status === 504 || grpcCode === 4 || grpcCode === 14
    || lower.includes('unavailable') || lower.includes('overloaded')) {
    return new VoiceServiceError('The voice service is temporarily unavailable. Please try again shortly.', 503, 'VOICE_PROVIDER_UNAVAILABLE');
  }
  console.error('[Voice] provider request failed:', (err && (err.name || err.code)) || 'unknown');
  return new VoiceServiceError('The voice request could not be completed. Please try again.', 502, 'VOICE_PROVIDER_ERROR');
}

function createVoiceService(options = {}) {
  const sttProvider = options.sttProvider || createGoogleSttProvider();
  const ttsProvider = options.ttsProvider || createGoogleTtsProvider();
  const getLimits = options.getLimits || limits;
  const parseAudioMetadata = options.parseAudioMetadata || ((buffer, mimeType) => (
    parseBuffer(buffer, { mimeType, size: buffer.length }, { duration: true })
  ));
  const log = options.logger || console;

  async function validateAudio({ audioBuffer, mimeType, size, durationMs }) {
    const cfg = getLimits();
    if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) {
      throw new VoiceValidationError('Audio recording is required.', 400, 'VOICE_AUDIO_REQUIRED');
    }
    const effectiveSize = Number.isFinite(size) ? size : audioBuffer.length;
    if (effectiveSize > cfg.maxAudioBytes || audioBuffer.length > cfg.maxAudioBytes) {
      throw new VoiceValidationError(
        `Audio recording is too large. Maximum size is ${cfg.maxAudioBytes} bytes.`,
        413,
        'VOICE_AUDIO_TOO_LARGE'
      );
    }
    const normalizedMime = normalizeMimeType(mimeType);
    if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
      throw new VoiceValidationError(
        'Unsupported audio format. Please use a supported browser or type your question.',
        415,
        'VOICE_UNSUPPORTED_AUDIO_TYPE'
      );
    }
    if (!hasValidMagicBytes(audioBuffer, normalizedMime)) {
      throw new VoiceValidationError(
        'The audio file appears to be invalid. Please record again.',
        422,
        'VOICE_INVALID_AUDIO'
      );
    }

    let durationSeconds = null;
    try {
      const metadata = await parseAudioMetadata(audioBuffer, normalizedMime);
      const duration = metadata && metadata.format ? Number(metadata.format.duration) : NaN;
      if (Number.isFinite(duration) && duration > 0) durationSeconds = duration;
    } catch (err) {
      throw new VoiceValidationError(
        'The audio recording could not be read. Please record again or type your question.',
        422,
        'VOICE_INVALID_AUDIO'
      );
    }

    // Some browser WebM recordings omit duration metadata. In that case we use
    // the client-provided duration only as a secondary check; the provider's
    // synchronous recognition limit and byte cap remain enforced.
    const durationHintSeconds = Number(durationMs) > 0 ? Number(durationMs) / 1000 : null;
    const effectiveDuration = durationSeconds !== null ? durationSeconds : durationHintSeconds;
    if (effectiveDuration !== null && effectiveDuration > cfg.maxDurationSeconds + 0.5) {
      throw new VoiceValidationError(
        `Audio recording is too long. Maximum duration is ${cfg.maxDurationSeconds} seconds.`,
        413,
        'VOICE_AUDIO_TOO_LONG'
      );
    }

    return { mimeType: normalizedMime, durationSeconds };
  }

  async function transcribe({ audioBuffer, mimeType, size, language = 'auto', durationMs }) {
    const requestedLanguage = normalizeRequestedLanguage(language, { allowAuto: true, fallback: 'auto' });
    if (!requestedLanguage) {
      throw new VoiceValidationError(
        'Language must be one of: auto, en, hi, te, ta, mr, ml, kn.',
        400,
        'VOICE_INVALID_LANGUAGE'
      );
    }
    if (durationMs !== undefined && durationMs !== null && durationMs !== '') {
      const parsed = Number(durationMs);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new VoiceValidationError('Invalid recording duration.', 400, 'VOICE_INVALID_DURATION');
      }
    }

    const parsedDurationMs = durationMs !== undefined && durationMs !== null && durationMs !== ''
      ? Number(durationMs)
      : null;
    await validateAudio({ audioBuffer, mimeType, size, durationMs: parsedDurationMs });

    let providerResult;
    try {
      providerResult = await sttProvider.transcribe({
        audioBuffer,
        mimeType: normalizeMimeType(mimeType),
        languageHint: requestedLanguage
      });
    } catch (err) {
      throw mapProviderError(err);
    } finally {
      // Best-effort cleanup of the temporary in-memory recording.
      if (Buffer.isBuffer(audioBuffer)) audioBuffer.fill(0);
    }

    const analysis = analyzeTranscript({
      transcript: providerResult && providerResult.transcript,
      detectedLanguage: providerResult && providerResult.rawDetectedLanguage,
      requestedLanguage
    });

    return {
      ...analysis,
      provider: (providerResult && providerResult.provider) || 'google-stt'
    };
  }

  async function synthesize({ text, language }) {
    const cfg = getLimits();
    if (typeof text !== 'string') {
      throw new VoiceValidationError('Text is required for speech synthesis.', 400, 'VOICE_TEXT_REQUIRED');
    }
    const cleaned = cleanTranscript(text);
    if (!cleaned) {
      throw new VoiceValidationError('Text cannot be empty.', 400, 'VOICE_TEXT_REQUIRED');
    }
    if (cleaned.length > cfg.maxTextChars) {
      throw new VoiceValidationError(
        `Text is too long for speech synthesis. Maximum is ${cfg.maxTextChars} characters.`,
        413,
        'VOICE_TEXT_TOO_LONG'
      );
    }
    const normalizedLanguage = normalizeLanguageCode(language);
    if (!normalizedLanguage || !isSupportedLanguage(normalizedLanguage)) {
      throw new VoiceValidationError(
        'Language must be one of: en, hi, te, ta, mr, ml, kn.',
        400,
        'VOICE_INVALID_LANGUAGE'
      );
    }

    let result;
    try {
      result = await ttsProvider.synthesize({ text: cleaned, language: normalizedLanguage });
    } catch (err) {
      throw mapProviderError(err);
    }
    if (!result || !Buffer.isBuffer(result.audioBuffer) || result.audioBuffer.length === 0) {
      throw new VoiceServiceError(
        'The voice provider returned an empty audio response. Please try again.',
        502,
        'VOICE_PROVIDER_EMPTY_AUDIO'
      );
    }
    if (result.audioBuffer.length > cfg.maxTtsAudioBytes) {
      throw new VoiceServiceError(
        'The synthesized audio response was too large.',
        502,
        'VOICE_PROVIDER_AUDIO_TOO_LARGE'
      );
    }

    return {
      audioBuffer: result.audioBuffer,
      contentType: result.contentType || 'audio/mpeg',
      language: normalizedLanguage,
      voice: result.voice || null,
      provider: result.provider || 'google-tts'
    };
  }

  return { transcribe, synthesize, validateAudio, log };
}

const defaultVoiceService = createVoiceService();

module.exports = {
  createVoiceService,
  defaultVoiceService,
  mapProviderError,
  hasValidMagicBytes,
  normalizeMimeType,
  ALLOWED_MIME_TYPES,
  limits
};
