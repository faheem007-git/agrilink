// Post-transcription language and clarification analysis.
//
// Important: Google Cloud Chirp 3 word-level confidence is NOT treated as a
// calibrated transcription confidence score. Clarification is driven only by
// reliable signals available to us: an empty/unclear transcript, a missing or
// unsupported detected language, or a clear script/language mismatch.
const { normalizeLanguageCode, isSupportedLanguage } = require('./voiceLanguages');

const SCRIPT_PATTERNS = {
  latin: /[A-Za-z]/g,
  devanagari: /[\u0900-\u097F]/g,
  telugu: /[\u0C00-\u0C7F]/g,
  tamil: /[\u0B80-\u0BFF]/g,
  malayalam: /[\u0D00-\u0D7F]/g,
  kannada: /[\u0C80-\u0CFF]/g
};

const SCRIPT_TO_LANGUAGES = {
  latin: ['en'],
  devanagari: ['hi', 'mr'],
  telugu: ['te'],
  tamil: ['ta'],
  malayalam: ['ml'],
  kannada: ['kn']
};

const LANGUAGE_TO_SCRIPT = {
  en: 'latin',
  hi: 'devanagari',
  mr: 'devanagari',
  te: 'telugu',
  ta: 'tamil',
  ml: 'malayalam',
  kn: 'kannada'
};

function cleanTranscript(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000);
}

function countScripts(text) {
  const counts = {};
  for (const [script, pattern] of Object.entries(SCRIPT_PATTERNS)) {
    const matches = text.match(pattern);
    counts[script] = matches ? matches.length : 0;
  }
  return counts;
}

function detectDominantLanguageFromScript(text, preferredLanguage = null) {
  const counts = countScripts(text);
  if (preferredLanguage && LANGUAGE_TO_SCRIPT[preferredLanguage]) {
    const preferredScript = LANGUAGE_TO_SCRIPT[preferredLanguage];
    if (counts[preferredScript] > 0) return preferredLanguage;
  }
  // Non-Latin Indian scripts are strong signals. Devanagari is shared by Hindi
  // and Marathi, so use the preferred language when one is known.
  const indicOrder = ['telugu', 'tamil', 'malayalam', 'kannada', 'devanagari'];
  let bestScript = null;
  let bestCount = 0;
  for (const script of indicOrder) {
    if (counts[script] > bestCount) {
      bestCount = counts[script];
      bestScript = script;
    }
  }
  if (bestScript && bestCount >= 2) {
    if (bestScript === 'devanagari') return preferredLanguage === 'mr' ? 'mr' : 'hi';
    return SCRIPT_TO_LANGUAGES[bestScript][0];
  }
  if (counts.latin >= 2) return 'en';
  return null;
}

function analyzeTranscript({
  transcript: rawTranscript,
  detectedLanguage: rawDetectedLanguage,
  requestedLanguage = 'auto'
}) {
  const transcript = cleanTranscript(rawTranscript);
  const requested = requestedLanguage === 'auto' ? 'auto' : normalizeLanguageCode(requestedLanguage);
  const detectedFromProvider = normalizeLanguageCode(rawDetectedLanguage);
  const hasProviderLanguage = typeof rawDetectedLanguage === 'string' && rawDetectedLanguage.trim().length > 0;
  const letterOrNumberCount = (transcript.match(/[\p{L}\p{N}]/gu) || []).length;
  const counts = countScripts(transcript);

  let needsClarification = false;
  let clarificationReason = null;

  const isTooShort = transcript.length === 0 || letterOrNumberCount < 2;
  const unsupportedDetected = requested === 'auto' && hasProviderLanguage && !detectedFromProvider;
  const languageNotDetected = requested === 'auto' && !hasProviderLanguage && !detectedFromProvider;

  // Choose the effective language. An explicit manual selection always wins.
  let effectiveLanguage = requested && requested !== 'auto' ? requested : detectedFromProvider;
  if (!effectiveLanguage) {
    effectiveLanguage = detectDominantLanguageFromScript(transcript, requested);
  }
  if (effectiveLanguage && !isSupportedLanguage(effectiveLanguage)) effectiveLanguage = null;

  const supportedNonLatinScripts = ['telugu', 'tamil', 'malayalam', 'kannada', 'devanagari']
    .filter((script) => counts[script] >= 2);
  const hasLatin = counts.latin >= 2;
  const mixedLanguage = hasLatin && supportedNonLatinScripts.length > 0
    || supportedNonLatinScripts.length > 1;

  let mixedLanguages = [];
  if (mixedLanguage) {
    const parts = [];
    const primaryScriptLanguage = effectiveLanguage && isSupportedLanguage(effectiveLanguage)
      ? effectiveLanguage
      : detectDominantLanguageFromScript(transcript, effectiveLanguage);
    if (primaryScriptLanguage) parts.push(primaryScriptLanguage);
    for (const script of supportedNonLatinScripts) {
      const code = script === 'devanagari'
        ? (effectiveLanguage === 'mr' ? 'mr' : 'hi')
        : SCRIPT_TO_LANGUAGES[script][0];
      if (!parts.includes(code)) parts.push(code);
    }
    if (hasLatin && !parts.includes('en')) parts.push('en');
    mixedLanguages = parts;
  }

  // Detect a clear script mismatch (e.g. provider reports Hindi but the
  // transcription contains only Telugu script and no Devanagari).
  let scriptMismatch = false;
  if (effectiveLanguage && LANGUAGE_TO_SCRIPT[effectiveLanguage]) {
    const expectedScript = LANGUAGE_TO_SCRIPT[effectiveLanguage];
    if (expectedScript !== 'latin' && counts[expectedScript] === 0) {
      const otherNonLatin = supportedNonLatinScripts.filter((script) => script !== expectedScript);
      if (otherNonLatin.length > 0) scriptMismatch = true;
    }
    if (expectedScript === 'latin' && !hasLatin) {
      const anyNonLatin = supportedNonLatinScripts.length > 0;
      if (anyNonLatin) scriptMismatch = true;
    }
  }

  if (isTooShort) {
    needsClarification = true;
    clarificationReason = 'unclear_transcript';
  } else if (languageNotDetected) {
    needsClarification = true;
    clarificationReason = 'language_not_detected';
  } else if (unsupportedDetected) {
    needsClarification = true;
    clarificationReason = 'unsupported_language';
  } else if (scriptMismatch) {
    needsClarification = true;
    clarificationReason = 'language_mismatch';
  }

  // If a script mismatch is flagged in auto mode, do not confidently claim a
  // provider language; keep the detected value only when consistent.
  const detectedLanguage = detectedFromProvider || null;

  return {
    transcript,
    requestedLanguage: requested || 'auto',
    detectedLanguage,
    language: effectiveLanguage || null,
    mixedLanguage,
    mixedLanguages,
    needsClarification,
    clarificationReason
  };
}

module.exports = {
  cleanTranscript,
  countScripts,
  detectDominantLanguageFromScript,
  analyzeTranscript
};
