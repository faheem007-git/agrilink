// Per-user rate limiting for the AI Copilot endpoint.
// Mounted after authenticate so the limiter key is the verified user id.
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

function envInt(name, fallback, min, max) {
  const parsed = parseInt(process.env[name], 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function createAiRateLimiter(overrides = {}) {
  const windowMs = overrides.windowMs || envInt('AI_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000, 1000, 24 * 60 * 60 * 1000);
  const limit = overrides.limit || envInt('AI_RATE_LIMIT_MAX', 20, 1, 1000);

  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
      if (req.user && req.user.id) return `user:${req.user.id}`;
      return `ip:${ipKeyGenerator(req.ip)}`;
    },
    handler: (req, res) => {
      const retryAfter = res.getHeader('Retry-After');
      res.status(429).json({
        error: 'Too many AI assistant requests. Please wait a little before trying again.',
        code: 'AI_RATE_LIMITED',
        ...(retryAfter ? { retryAfterSeconds: Number(retryAfter) } : {})
      });
    }
  });
}

module.exports = { createAiRateLimiter };
