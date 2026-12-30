// Supported spoken-language definitions for the AgriLink Voice Assistant.
// Locale codes follow the Google Cloud Speech-to-Text V2 and Text-to-Speech
// BCP-47 values verified for Chirp 3 / Chirp 3 HD in supported regions.
const LANGUAGE_DEFINITIONS = Object.freeze({
  en: Object.freeze({
    code: 'en',
    locale: 'en-IN',
    name: 'English (India)',
    native: 'English',
    script: 'Latin',
    defaultVoice: 'en-IN-Chirp3-HD-Aoede',
    sampleText: 'Hello! I am your AgriLink assistant. Ask me about your crops, orders or market insights.'
  }),
  hi: Object.freeze({
    code: 'hi',
    locale: 'hi-IN',
    name: 'Hindi',
    native: 'हिंदी',
    script: 'Devanagari',
    defaultVoice: 'hi-IN-Chirp3-HD-Aoede',
    sampleText: 'नमस्ते! मैं आपका एग्रीलिंक सहायक हूँ। आप अपनी फसलों, ऑर्डर या बाजार की जानकारी पूछ सकते हैं।'
  }),
  te: Object.freeze({
    code: 'te',
    locale: 'te-IN',
    name: 'Telugu',
    native: 'తెలుగు',
    script: 'Telugu',
    defaultVoice: 'te-IN-Chirp3-HD-Aoede',
    sampleText: 'నమస్కారం! నేను మీ అగ్రిలింక్ సహాయకుడిని. మీ పంటలు, ఆర్డర్లు లేదా మార్కెట్ సమాచారం గురించి అడగవచ్చు.'
  }),
  ta: Object.freeze({
    code: 'ta',
    locale: 'ta-IN',
    name: 'Tamil',
    native: 'தமிழ்',
    script: 'Tamil',
    defaultVoice: 'ta-IN-Chirp3-HD-Aoede',
    sampleText: 'வணக்கம்! நான் உங்கள் அக்ரிலிங்க் உதவியாளர். உங்கள் பயிர்கள், ஆர்டர்கள் அல்லது சந்தை தகவல்களைப் பற்றி கேட்கலாம்.'
  }),
  mr: Object.freeze({
    code: 'mr',
    locale: 'mr-IN',
    name: 'Marathi',
    native: 'मराठी',
    script: 'Devanagari',
    defaultVoice: 'mr-IN-Chirp3-HD-Aoede',
    sampleText: 'नमस्कार! मी तुमचा अॅग्रीलिंक सहाय्यक आहे. तुम्ही तुमची पिके, ऑर्डर किंवा बाजाराची माहिती विचारू शकता.'
  }),
  ml: Object.freeze({
    code: 'ml',
    locale: 'ml-IN',
    name: 'Malayalam',
    native: 'മലയാളം',
    script: 'Malayalam',
    defaultVoice: 'ml-IN-Chirp3-HD-Aoede',
    sampleText: 'നമസ്കാരം! ഞാൻ നിങ്ങളുടെ അഗ്രിലിങ്ക് സഹായിയാണ്. നിങ്ങളുടെ വിളകൾ, ഓർഡറുകൾ അല്ലെങ്കിൽ വിപണി വിവരങ്ങൾ ചോദിക്കാം.'
  }),
  kn: Object.freeze({
    code: 'kn',
    locale: 'kn-IN',
    name: 'Kannada',
    native: 'ಕನ್ನಡ',
    script: 'Kannada',
    defaultVoice: 'kn-IN-Chirp3-HD-Aoede',
    sampleText: 'ನಮಸ್ಕಾರ! ನಾನು ನಿಮ್ಮ ಅಗ್ರಿಲಿಂಕ್ ಸಹಾಯಕ. ನಿಮ್ಮ ಬೆಳೆಗಳು, ಆದೇಶಗಳು ಅಥವಾ ಮಾರುಕಟ್ಟೆ ಮಾಹಿತಿಯ ಬಗ್ಗೆ ಕೇಳಬಹುದು.'
  })
});

const SUPPORTED_LANGUAGE_CODES = Object.freeze(Object.keys(LANGUAGE_DEFINITIONS));
const AUTO_LANGUAGE = 'auto';

function normalizeLanguageCode(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  const base = trimmed.split(/[-_]/)[0];
  return SUPPORTED_LANGUAGE_CODES.includes(base) ? base : null;
}

function normalizeRequestedLanguage(value, { allowAuto = true, fallback = null } = {}) {
  if (value === undefined || value === null || value === '') {
    return fallback !== null ? fallback : (allowAuto ? AUTO_LANGUAGE : null);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === AUTO_LANGUAGE) return allowAuto ? AUTO_LANGUAGE : null;
  return normalizeLanguageCode(trimmed);
}

function isSupportedLanguage(code) {
  return SUPPORTED_LANGUAGE_CODES.includes(code);
}

function getLanguageConfig(code) {
  return isSupportedLanguage(code) ? LANGUAGE_DEFINITIONS[code] : null;
}

function getTtsVoiceForLanguage(code, env = process.env) {
  const config = getLanguageConfig(code);
  if (!config) return null;
  const envKey = `VOICE_TTS_VOICE_${code.toUpperCase()}`;
  const override = typeof env[envKey] === 'string' ? env[envKey].trim() : '';
  // Only accept a conservative Chirp 3 HD voice identifier so an accidentally
  // malformed env value cannot inject arbitrary request data.
  if (override && /^[a-z]{2}-IN-Chirp3-HD-[A-Za-z]+$/.test(override)) {
    return override;
  }
  return config.defaultVoice;
}

module.exports = {
  LANGUAGE_DEFINITIONS,
  SUPPORTED_LANGUAGE_CODES,
  AUTO_LANGUAGE,
  normalizeLanguageCode,
  normalizeRequestedLanguage,
  isSupportedLanguage,
  getLanguageConfig,
  getTtsVoiceForLanguage
};
