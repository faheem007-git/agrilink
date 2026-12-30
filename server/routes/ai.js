// AgriLink AI Copilot — authenticated chat endpoint.
// The Gemini API key and all tool execution stay server-side.
const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { requireRole } = require('../middleware/roles');
const { createAiRateLimiter } = require('../middleware/aiRateLimit');
const {
  defaultAiService,
  validateChatRequest,
  AiValidationError,
  AiServiceError
} = require('../services/aiService');

const aiRateLimiter = createAiRateLimiter();

// POST /api/ai/chat
// Body: { message: string, history?: [{ role: 'user'|'assistant', content: string }], language?: 'auto'|'en'|'hi'|'te' }
router.post(
  '/chat',
  authenticate,
  requireRole('farmer', 'buyer', 'admin'),
  aiRateLimiter,
  async (req, res) => {
    try {
      const input = validateChatRequest(req.body);
      const service = req.app.locals.aiService || defaultAiService;
      const result = await service.chat({
        user: { id: req.user.id, role: req.user.role },
        ...input
      });
      return res.json({ success: true, data: result });
    } catch (err) {
      if (err instanceof AiValidationError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      if (err instanceof AiServiceError) {
        if (err.statusCode >= 500) {
          console.error(`[AI] chat failed: code=${err.code} status=${err.statusCode}`);
        }
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      console.error('[AI] unexpected chat error:', err && err.name ? err.name : 'unknown');
      return res.status(500).json({
        error: 'The AI assistant encountered an unexpected error. Please try again.',
        code: 'AI_INTERNAL_ERROR'
      });
    }
  }
);

module.exports = router;
