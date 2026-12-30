// AgriLink Voice Assistant routes: authenticated STT/TTS.
// Audio is processed in memory and never stored on disk or in the database.
const express = require('express');
const multer = require('multer');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { requireRole } = require('../middleware/roles');
const { createVoiceRateLimiter } = require('../middleware/voiceRateLimit');
const { defaultVoiceService, limits } = require('../services/voice/voiceService');
const { VoiceValidationError, VoiceServiceError } = require('../services/voice/voiceErrors');

const sttRateLimiter = createVoiceRateLimiter({
  bucket: 'stt',
  windowEnv: 'VOICE_STT_RATE_LIMIT_WINDOW_MS',
  limitEnv: 'VOICE_STT_RATE_LIMIT_MAX',
  limit: parseInt(process.env.VOICE_STT_RATE_LIMIT_MAX, 10) || undefined,
  windowMs: parseInt(process.env.VOICE_STT_RATE_LIMIT_WINDOW_MS, 10) || undefined,
  code: 'VOICE_STT_RATE_LIMITED',
  message: 'Too many voice transcription requests. Please wait a little before trying again.'
});

const ttsRateLimiter = createVoiceRateLimiter({
  bucket: 'tts',
  windowEnv: 'VOICE_TTS_RATE_LIMIT_WINDOW_MS',
  limitEnv: 'VOICE_TTS_RATE_LIMIT_MAX',
  limit: parseInt(process.env.VOICE_TTS_RATE_LIMIT_MAX, 10) || undefined,
  windowMs: parseInt(process.env.VOICE_TTS_RATE_LIMIT_WINDOW_MS, 10) || undefined,
  code: 'VOICE_TTS_RATE_LIMITED',
  message: 'Too many voice playback requests. Please wait a little before trying again.'
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: limits().maxAudioBytes,
    files: 1,
    fields: 6,
    fieldSize: 1024
  }
}).single('audio');

function handleUpload(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: 'Audio recording is too large.',
          code: 'VOICE_AUDIO_TOO_LARGE'
        });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_FIELD_COUNT') {
        return res.status(400).json({
          error: 'Send exactly one audio file in the "audio" field.',
          code: 'VOICE_INVALID_UPLOAD'
        });
      }
      return res.status(400).json({
        error: 'Invalid audio upload.',
        code: 'VOICE_INVALID_UPLOAD'
      });
    }
    return res.status(400).json({
      error: 'Invalid audio upload.',
      code: 'VOICE_INVALID_UPLOAD'
    });
  });
}

function getService(req) {
  return req.app.locals.voiceService || defaultVoiceService;
}

function sendVoiceError(res, err) {
  if (err instanceof VoiceValidationError || err instanceof VoiceServiceError) {
    if (err.statusCode >= 500) {
      console.error(`[Voice] request failed: code=${err.code} status=${err.statusCode}`);
    }
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }
  console.error('[Voice] unexpected error:', err && err.name ? err.name : 'unknown');
  return res.status(500).json({
    error: 'The voice request encountered an unexpected error. Please try again.',
    code: 'VOICE_INTERNAL_ERROR'
  });
}

// POST /api/voice/transcribe
// multipart/form-data: audio=<file>, language=auto|en|hi|te|ta|mr|ml|kn, durationMs=<optional>
router.post(
  '/transcribe',
  authenticate,
  requireRole('farmer', 'buyer', 'admin'),
  sttRateLimiter,
  handleUpload,
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    try {
      if (!req.file) {
        return res.status(400).json({
          error: 'Audio recording is required in the "audio" field.',
          code: 'VOICE_AUDIO_REQUIRED'
        });
      }
      const language = req.body && req.body.language !== undefined ? req.body.language : 'auto';
      const durationMs = req.body && req.body.durationMs !== undefined ? req.body.durationMs : undefined;
      const result = await getService(req).transcribe({
        audioBuffer: req.file.buffer,
        mimeType: req.file.mimetype,
        size: req.file.size,
        language,
        durationMs
      });
      return res.json({ success: true, data: result });
    } catch (err) {
      return sendVoiceError(res, err);
    } finally {
      if (req.file && Buffer.isBuffer(req.file.buffer)) req.file.buffer.fill(0);
    }
  }
);

// POST /api/voice/synthesize
// JSON: { text: string, language: en|hi|te|ta|mr|ml|kn }
router.post(
  '/synthesize',
  authenticate,
  requireRole('farmer', 'buyer', 'admin'),
  ttsRateLimiter,
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    try {
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      const result = await getService(req).synthesize({
        text: body.text,
        language: body.language
      });
      res.set({
        'Content-Type': result.contentType || 'audio/mpeg',
        'Content-Length': result.audioBuffer.length,
        'X-Voice-Language': result.language || '',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.send(result.audioBuffer);
    } catch (err) {
      return sendVoiceError(res, err);
    }
  }
);

// GET /api/voice/tts?text=...&lang=...
// Backwards-compatible route, now backed by the selected Google Cloud TTS
// provider rather than the unofficial translate.google.com endpoint.
router.get(
  '/tts',
  authenticate,
  requireRole('farmer', 'buyer', 'admin'),
  ttsRateLimiter,
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    try {
      const text = req.query.text;
      const language = req.query.lang !== undefined ? req.query.lang : (req.query.language !== undefined ? req.query.language : 'en');
      const result = await getService(req).synthesize({ text, language });
      res.set({
        'Content-Type': result.contentType || 'audio/mpeg',
        'Content-Length': result.audioBuffer.length,
        'X-Voice-Language': result.language || '',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.send(result.audioBuffer);
    } catch (err) {
      return sendVoiceError(res, err);
    }
  }
);

module.exports = router;
