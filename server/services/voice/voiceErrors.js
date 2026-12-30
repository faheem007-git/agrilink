class VoiceValidationError extends Error {
  constructor(message, statusCode = 400, code = 'VOICE_INVALID_INPUT') {
    super(message);
    this.name = 'VoiceValidationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

class VoiceServiceError extends Error {
  constructor(message, statusCode = 502, code = 'VOICE_PROVIDER_ERROR') {
    super(message);
    this.name = 'VoiceServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

module.exports = { VoiceValidationError, VoiceServiceError };
