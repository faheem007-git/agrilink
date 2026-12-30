// Per-user rate limiting for the voice STT/TTS endpoints.
// Mounted after authenticate so the key is the verified user id.
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

function envInt(name, fallback, min, max) {
  const parsed = parseInt(process.env[name], 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function createVoiceRateLimiter(overrides = {}) {
  const windowMs = overrides.windowMs
    || envInt(overrides.windowEnv || 'VOICE_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000, 1000, 24 * 60 * 60 * 1000);
  const limit = overrides.limit
    || envInt(overrides.limitEnv || 'VOICE_RATE_LIMIT_MAX', 30, 1, 10000);
  const code = overrides.code || 'VOICE_RATE_LIMITED';
  const defaultMessages = {
    VOICE_STT_RATE_LIMITED: 'Too many voice transcription requests. Please wait a little before trying again.',
    VOICE_TTS_RATE_LIMITED: 'Too many voice playback requests. Please wait a little before trying again.'
  };
  const message = overrides.message || defaultMessages[code] || 'Too many voice requests. Please wait a little before trying again.';

  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
      if (req.user && req.user.id) return `voice:${overrides.bucket || 'default'}:user:${req.user.id}`;
      return `voice:${overrides.bucket || 'default'}:ip:${ipKeyGenerator(req.ip)}`;
    },
    handler: (req, res) => {
      const retryAfter = res.getHeader('Retry-After');
      res.status(429).json({
        error: message,
        code,
        ...(retryAfter ? { retryAfterSeconds: Number(retryAfter) } : {})
      });
    }
  });
}

module.exports = { createVoiceRateLimiter };
