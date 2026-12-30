export const VOICE_LANGUAGES = [
  { code: 'en', name: 'English (India)', native: 'English', locale: 'en-IN' },
  { code: 'hi', name: 'Hindi', native: 'हिंदी', locale: 'hi-IN' },
  { code: 'te', name: 'Telugu', native: 'తెలుగు', locale: 'te-IN' },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்', locale: 'ta-IN' },
  { code: 'mr', name: 'Marathi', native: 'मराठी', locale: 'mr-IN' },
  { code: 'ml', name: 'Malayalam', native: 'മലയാളം', locale: 'ml-IN' },
  { code: 'kn', name: 'Kannada', native: 'ಕನ್ನಡ', locale: 'kn-IN' }
];

export const VOICE_LANGUAGE_OPTIONS = [
  { code: 'auto', name: 'Auto-detect', native: 'Auto-detect' },
  ...VOICE_LANGUAGES
];

export const SUPPORTED_VOICE_LANGUAGE_CODES = VOICE_LANGUAGES.map((language) => language.code);

export function getVoiceLanguage(code) {
  return VOICE_LANGUAGES.find((language) => language.code === code) || null;
}

export function getVoiceLanguageLabel(code) {
  if (code === 'auto') return 'Auto-detect';
  const language = getVoiceLanguage(code);
  return language ? language.name : '';
}

// Lightweight script-based hint used only to choose a TTS voice for a reply
// when the user explicitly selected auto-detect. It is not speech recognition.
export function inferTextLanguage(text, preferredLanguage = null) {
  if (!text || typeof text !== 'string') return preferredLanguage || 'en';
  if (preferredLanguage && preferredLanguage !== 'auto') return preferredLanguage;
  const counts = {
    te: (text.match(/[\u0C00-\u0C7F]/g) || []).length,
    ta: (text.match(/[\u0B80-\u0BFF]/g) || []).length,
    ml: (text.match(/[\u0D00-\u0D7F]/g) || []).length,
    kn: (text.match(/[\u0C80-\u0CFF]/g) || []).length,
    devanagari: (text.match(/[\u0900-\u097F]/g) || []).length,
    latin: (text.match(/[A-Za-z]/g) || []).length
  };
  if (counts.te >= 2 && counts.te >= counts.ta && counts.te >= counts.ml && counts.te >= counts.kn) return 'te';
  if (counts.ta >= 2 && counts.ta >= counts.ml && counts.ta >= counts.kn) return 'ta';
  if (counts.ml >= 2 && counts.ml >= counts.kn) return 'ml';
  if (counts.kn >= 2) return 'kn';
  if (counts.devanagari >= 2) return 'hi';
  if (counts.latin >= 2) return 'en';
  return 'en';
}

export function clarificationMessage(reason) {
  switch (reason) {
    case 'unclear_transcript':
      return 'We could not hear enough to transcribe that reliably. Please try again or type your question.';
    case 'language_not_detected':
      return 'We could not reliably detect the spoken language. Please choose a language or type your question.';
    case 'unsupported_language':
      return 'That speech did not match one of the supported languages. Please choose a language and try again.';
    case 'language_mismatch':
      return 'The transcription did not match the detected language. Please check or edit the text before sending.';
    default:
      return 'Please check the transcription before sending, or try recording again.';
  }
}
