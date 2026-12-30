import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { api } from '../../services/api';
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder';
import { useVoicePlayback } from '../../hooks/useVoicePlayback';
import {
  VOICE_LANGUAGE_OPTIONS,
  SUPPORTED_VOICE_LANGUAGE_CODES,
  getVoiceLanguage,
  getVoiceLanguageLabel,
  inferTextLanguage,
  clarificationMessage
} from '../../constants/voiceLanguages';
import {
  Sparkles, Send, Trash2, Bot, User, Loader2, AlertCircle,
  ShieldCheck, Languages, MessageSquare, ArrowRight, Sprout,
  Mic, Square, Volume2, VolumeX, Pause, Play, RotateCcw, AudioLines
} from 'lucide-react';

const MAX_MESSAGE_LENGTH = 2000;
const MAX_STORED_MESSAGES = 40;
const MAX_HISTORY_MESSAGES = 12;
const MAX_HISTORY_CONTENT = 4000;
const MAX_HISTORY_TOTAL = 12000;
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

const SUGGESTED_QUESTIONS = {
  farmer: [
    'Which buyers have open requirements that match my produce?',
    'What crops are available on AgriLink and what are their reference prices?',
    'Can you explain the market outlook for tomato in Eluru?',
    'Which of my produce listings are currently available?',
    'What is the status of my orders and deliveries?',
    'How do I create a produce listing on AgriLink?'
  ],
  buyer: [
    'Which farmers currently have tomato available?',
    'Why did a supplier match my requirement? Explain my top match scores.',
    'What open requirements does my organization have?',
    'Can you explain the market outlook for tomato in Eluru?',
    'What is the status of my orders and deliveries?',
    'How do purchase requests and negotiations work on AgriLink?'
  ],
  admin: [
    'Give me a platform overview.',
    'Can you explain the market outlook for tomato in Eluru?',
    'Summarize current orders by status.',
    'What crops and reference prices are in the catalogue?'
  ]
};

function storageKey(userId) {
  return `agrilink_ai_chat_${userId || 'guest'}`;
}

function voicePreferencesKey(userId) {
  return `agrilink_ai_voice_${userId || 'guest'}`;
}

function defaultConversationLanguage(appLanguage) {
  return SUPPORTED_VOICE_LANGUAGE_CODES.includes(appLanguage) ? appLanguage : 'auto';
}

function loadVoicePreferences(userId, fallbackLanguage) {
  const fallback = {
    language: fallbackLanguage,
    autoPlay: false,
    muted: false
  };
  try {
    const raw = localStorage.getItem(voicePreferencesKey(userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const language = VOICE_LANGUAGE_OPTIONS.some((option) => option.code === parsed.language)
      ? parsed.language
      : fallbackLanguage;
    return {
      language,
      autoPlay: parsed.autoPlay === true,
      muted: parsed.muted === true
    };
  } catch {
    return fallback;
  }
}

function saveVoicePreferences(userId, preferences) {
  if (!userId) return;
  try {
    localStorage.setItem(voicePreferencesKey(userId), JSON.stringify(preferences));
  } catch {
    // Preferences can be unavailable (private mode / quota); voice still works in memory.
  }
}

function fileExtensionForMimeType(mimeType) {
  const normalized = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (normalized === 'audio/ogg') return 'ogg';
  if (normalized === 'audio/wav' || normalized === 'audio/x-wav' || normalized === 'audio/wave') return 'wav';
  if (normalized === 'audio/mpeg' || normalized === 'audio/mp3') return 'mp3';
  if (normalized === 'audio/mp4' || normalized === 'audio/m4a' || normalized === 'audio/x-m4a') return 'm4a';
  return 'webm';
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor((ms || 0) / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function voiceLanguageOptionLabel(option) {
  if (option.code === 'auto') return getVoiceLanguageLabel('auto');
  if (!option.native || option.name.toLowerCase().startsWith(option.native.toLowerCase())) {
    return option.name;
  }
  return `${option.native} (${option.name})`;
}

function sanitizeStoredMessages(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_STORED_MESSAGES)
    .map((m, idx) => ({
      id: typeof m.id === 'string' ? m.id : `stored_${idx}_${m.role}`,
      role: m.role,
      content: m.content.slice(0, 8000),
      createdAt: typeof m.createdAt === 'string' ? m.createdAt : null,
      disclaimer: typeof m.disclaimer === 'string' ? m.disclaimer : null,
      language: SUPPORTED_VOICE_LANGUAGE_CODES.includes(m.language) ? m.language : null
    }));
}

function loadStoredMessages(userId) {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    return sanitizeStoredMessages(JSON.parse(raw));
  } catch {
    return [];
  }
}

function buildHistory(messages) {
  const selected = [];
  let totalChars = 0;

  for (let i = messages.length - 1; i >= 0 && selected.length < MAX_HISTORY_MESSAGES; i -= 1) {
    const m = messages[i];
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue;
    const content = m.content.trim().slice(0, MAX_HISTORY_CONTENT);
    if (!content) continue;

    const remaining = MAX_HISTORY_TOTAL - totalChars;
    if (remaining <= 0) break;
    if (content.length > remaining) {
      selected.unshift({ role: m.role, content: content.slice(0, remaining) });
      totalChars += remaining;
      break;
    }
    selected.unshift({ role: m.role, content });
    totalChars += content.length;
  }

  while (selected.length > 0 && selected[0].role !== 'user') {
    selected.shift();
  }
  return selected;
}

function friendlyError(err) {
  const raw = err && err.message ? String(err.message) : '';
  if (!raw) return 'The AI assistant could not complete that request. Please try again.';
  if (/failed to fetch|networkerror|load failed/i.test(raw)) {
    return 'Unable to reach the AgriLink server. Check your connection and try again.';
  }
  return raw;
}

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export const AiCopilotPage = ({ onNavigate, autoFocusVoice = false }) => {
  const { user, role } = useAuth();
  const { language, currentLanguage } = useLanguage();
  const userId = user && user.id ? user.id : null;
  const safeRole = ['farmer', 'buyer', 'admin'].includes(role) ? role : null;
  const appVoiceLanguage = defaultConversationLanguage(language);

  const [messages, setMessages] = useState(() => loadStoredMessages(userId));
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastFailedText, setLastFailedText] = useState('');
  const [voicePreferences, setVoicePreferences] = useState(() => loadVoicePreferences(userId, appVoiceLanguage));
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [clarification, setClarification] = useState(null);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const micButtonRef = useRef(null);
  const handleRecordingReadyRef = useRef(null);

  const voiceLanguage = voicePreferences.language;
  const autoPlay = voicePreferences.autoPlay;
  const muted = voicePreferences.muted;

  const {
    isRecording,
    isRequesting,
    elapsedMs,
    error: recorderError,
    startRecording,
    stopRecording,
    cancelRecording,
    clearError: clearRecorderError
  } = useVoiceRecorder({
    onRecordingReady: (recording) => {
      if (handleRecordingReadyRef.current) handleRecordingReadyRef.current(recording);
    }
  });

  const playback = useVoicePlayback({ muted });
  const {
    activeId: activePlaybackId,
    status: playbackStatus,
    error: playbackError,
    playReply,
    pause: pausePlayback,
    resume: resumePlayback,
    stop: stopPlayback,
    clearAudioCache,
    clearPlaybackError
  } = playback;

  const suggestions = useMemo(() => (safeRole ? SUGGESTED_QUESTIONS[safeRole] : []), [safeRole]);
  const languageLabel = currentLanguage && currentLanguage.native ? currentLanguage.native : 'English';
  const selectedVoiceLanguage = getVoiceLanguage(voiceLanguage);

  const clearAllErrors = () => {
    setError('');
    setVoiceError('');
    clearRecorderError();
    clearPlaybackError();
  };

  const updateVoicePreferences = (patch) => {
    setVoicePreferences((prev) => {
      const next = { ...prev, ...patch };
      saveVoicePreferences(userId, next);
      return next;
    });
  };

  // Load per-user conversation when the authenticated account changes.
  useEffect(() => {
    setMessages(loadStoredMessages(userId));
    setInput('');
    setError('');
    setLastFailedText('');
    setVoiceError('');
    setClarification(null);
    setIsTranscribing(false);
    setVoicePreferences(loadVoicePreferences(userId, appVoiceLanguage));
    clearAudioCache();
    // appVoiceLanguage is only the fallback on account switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Persist conversation locally for this account only.
  useEffect(() => {
    if (!userId) return;
    try {
      const toStore = messages.slice(-MAX_STORED_MESSAGES);
      localStorage.setItem(storageKey(userId), JSON.stringify(toStore));
    } catch {
      // Storage can be unavailable (private mode / quota); chat still works in memory.
    }
  }, [messages, userId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading, clarification, isTranscribing]);

  useEffect(() => {
    if (clarification && inputRef.current) {
      inputRef.current.focus();
    }
  }, [clarification]);

  useEffect(() => {
    if (!autoFocusVoice || !micButtonRef.current) return;
    micButtonRef.current.focus();
    if (typeof micButtonRef.current.scrollIntoView === 'function') {
      micButtonRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [autoFocusVoice]);

  const sendMessage = async (rawText, options = {}) => {
    const text = (rawText !== undefined ? rawText : input).trim();
    if (!text || loading || !safeRole) return;

    if (text.length > MAX_MESSAGE_LENGTH) {
      setError(`Message is too long. Maximum length is ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }

    const requestLanguage = SUPPORTED_VOICE_LANGUAGE_CODES.includes(options.languageOverride)
      ? options.languageOverride
      : (options.languageOverride === 'auto' ? 'auto' : voiceLanguage);

    const history = buildHistory(messages);
    const userMessage = {
      id: makeId('user'),
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
      language: requestLanguage === 'auto' ? null : requestLanguage
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setError('');
    setLastFailedText('');
    setVoiceError('');
    setClarification(null);
    clearRecorderError();
    clearPlaybackError();
    setLoading(true);

    try {
      const res = await api.aiChat({ message: text, history, language: requestLanguage });
      const data = res && res.data ? res.data : null;
      const reply = data && typeof data.reply === 'string' ? data.reply.trim() : '';
      if (!reply) {
        throw new Error('The AI assistant returned an empty response. Please try rephrasing your question.');
      }
      const replyLanguage = requestLanguage === 'auto'
        ? inferTextLanguage(reply, null)
        : requestLanguage;
      const assistantId = makeId('assistant');
      setMessages((prev) => [
        ...prev,
        {
          id: assistantId,
          role: 'assistant',
          content: reply,
          createdAt: data.generatedAt || new Date().toISOString(),
          disclaimer: data.disclaimer || null,
          language: replyLanguage
        }
      ]);
      if (autoPlay && !muted) {
        playReply({ id: assistantId, text: reply, language: replyLanguage });
      }
    } catch (err) {
      // Remove the unanswered user bubble and restore the text so it can be edited or retried.
      setMessages((prev) => prev.filter((m) => m.id !== userMessage.id));
      setLastFailedText(text);
      setError(friendlyError(err));
      setInput((prev) => (prev ? prev : text));
    } finally {
      setLoading(false);
      if (inputRef.current) inputRef.current.focus();
    }
  };

  const handleRecordingReady = async ({ blob, durationMs, mimeType }) => {
    if (!safeRole) return;
    if (!blob || !blob.size) {
      setVoiceError('No audio was recorded. Please try again or type your question instead.');
      return;
    }
    if (blob.size > MAX_AUDIO_BYTES) {
      setVoiceError('That recording is too large. Please keep it under 60 seconds or type your question instead.');
      return;
    }

    setVoiceError('');
    clearRecorderError();
    setClarification(null);
    setIsTranscribing(true);

    try {
      const formData = new FormData();
      formData.append('audio', blob, `recording.${fileExtensionForMimeType(mimeType || blob.type)}`);
      formData.append('language', voiceLanguage);
      formData.append('durationMs', String(Math.max(0, Math.round(durationMs || 0))));

      const res = await api.transcribeVoice(formData);
      const data = res && res.data ? res.data : null;
      const transcript = data && typeof data.transcript === 'string' ? data.transcript.trim() : '';

      if (!data || data.needsClarification) {
        const reason = data && data.clarificationReason ? data.clarificationReason : 'unclear_transcript';
        if (transcript) setInput(transcript);
        setClarification({
          reason,
          message: clarificationMessage(reason),
          transcript,
          detectedLanguage: data && data.detectedLanguage ? data.detectedLanguage : null
        });
        setIsTranscribing(false);
        return;
      }

      if (!transcript) {
        setClarification({
          reason: 'unclear_transcript',
          message: clarificationMessage('unclear_transcript'),
          transcript: '',
          detectedLanguage: data.detectedLanguage || null
        });
        setIsTranscribing(false);
        return;
      }

      let sendLanguage = voiceLanguage;
      if (voiceLanguage === 'auto') {
        sendLanguage = SUPPORTED_VOICE_LANGUAGE_CODES.includes(data.language) ? data.language : 'auto';
      }
      setIsTranscribing(false);
      await sendMessage(transcript, { languageOverride: sendLanguage });
    } catch (err) {
      setVoiceError(friendlyError(err));
    } finally {
      setIsTranscribing(false);
    }
  };

  handleRecordingReadyRef.current = handleRecordingReady;

  const handleSubmit = (e) => {
    e.preventDefault();
    sendMessage();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const handleSuggestion = (question) => {
    if (loading) return;
    sendMessage(question);
  };

  const handleClear = () => {
    if (loading) return;
    setMessages([]);
    setError('');
    setLastFailedText('');
    setVoiceError('');
    setClarification(null);
    clearRecorderError();
    clearPlaybackError();
    stopPlayback();
    clearAudioCache();
    if (userId) {
      try {
        localStorage.removeItem(storageKey(userId));
      } catch {
        // ignore
      }
    }
  };

  const handleVoiceLanguageChange = (e) => {
    updateVoicePreferences({ language: e.target.value });
    setClarification(null);
    setVoiceError('');
  };

  const handleToggleRecording = async () => {
    if (loading || isTranscribing || isRequesting) return;
    if (isRecording) {
      stopRecording();
      return;
    }
    setClarification(null);
    setVoiceError('');
    clearRecorderError();
    await startRecording();
  };

  const handleRecordAgain = async () => {
    if (loading || isTranscribing || isRecording || isRequesting) return;
    setClarification(null);
    setVoiceError('');
    clearRecorderError();
    await startRecording();
  };

  const handleToggleReplyPlayback = async (message) => {
    const languageForReply = message.language && SUPPORTED_VOICE_LANGUAGE_CODES.includes(message.language)
      ? message.language
      : inferTextLanguage(message.content, null);
    if (activePlaybackId === message.id) {
      if (playbackStatus === 'playing') {
        pausePlayback();
        return;
      }
      if (playbackStatus === 'paused') {
        await resumePlayback();
        return;
      }
      if (playbackStatus === 'loading') return;
    }
    await playReply({
      id: message.id,
      text: message.content,
      language: languageForReply,
      restart: false
    });
  };

  const handleReplayReply = async (message) => {
    const languageForReply = message.language && SUPPORTED_VOICE_LANGUAGE_CODES.includes(message.language)
      ? message.language
      : inferTextLanguage(message.content, null);
    await playReply({
      id: message.id,
      text: message.content,
      language: languageForReply,
      restart: true
    });
  };

  const replyPlaybackLabel = (message) => {
    if (activePlaybackId !== message.id) return 'Play reply aloud';
    if (playbackStatus === 'loading') return 'Preparing audio';
    if (playbackStatus === 'playing') return 'Pause reply';
    if (playbackStatus === 'paused') return 'Resume reply';
    return 'Play reply aloud';
  };

  if (!user || !safeRole) {
    return (
      <div className="max-w-xl mx-auto bg-white rounded-3xl border border-slate-200 shadow-sm p-8 text-center">
        <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-4">
          <Sparkles className="w-7 h-7" />
        </div>
        <h1 className="text-2xl font-black text-slate-900">AgriLink AI</h1>
        <p className="text-sm text-slate-500 mt-2">
          Sign in as a farmer, buyer or administrator to ask AgriLink AI about your listings, matches, market insights and orders.
        </p>
        <button
          onClick={() => onNavigate && onNavigate('auth')}
          className="mt-5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition"
        >
          Sign in to continue
        </button>
      </div>
    );
  }

  const shownVoiceError = error || voiceError || recorderError || playbackError;
  const isChatError = Boolean(error);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-700 to-teal-500 text-white flex items-center justify-center shadow-md shadow-emerald-700/20 flex-shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-black text-slate-900">AgriLink AI</h1>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 uppercase tracking-wider border border-emerald-200">
                {safeRole}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                Gemini-powered
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-700 border border-teal-200 inline-flex items-center gap-1">
                <AudioLines className="w-3 h-3" />
                Voice enabled
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl">
              Ask about AgriLink listings, buyers, suppliers, matching scores, market insights, orders and delivery status — by typing or speaking.
            </p>
          </div>
        </div>

        <button
          onClick={handleClear}
          disabled={loading || messages.length === 0}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear chat
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-5 items-start">
        {/* Chat panel */}
        <section className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden flex flex-col h-[620px] sm:h-[680px]">
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-gradient-to-b from-slate-50/60 to-white"
            aria-live="polite"
          >
            {messages.length === 0 && !loading && (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center mb-3">
                  <Bot className="w-6 h-6" />
                </div>
                <h2 className="text-base font-bold text-slate-900">How can I help you today?</h2>
                <p className="text-xs text-slate-500 mt-1.5 max-w-md">
                  I only read data your {safeRole} account is allowed to see, and I never create, change, approve or pay for anything.
                  Pick a suggested question, type your own below, or use the microphone to speak in your language.
                </p>
              </div>
            )}

            {messages.map((m) => {
              const isUser = m.role === 'user';
              const isActiveAudio = activePlaybackId === m.id;
              const isAudioLoading = isActiveAudio && playbackStatus === 'loading';
              return (
                <div key={m.id} className={`flex items-start gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}>
                  {!isUser && (
                    <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center flex-shrink-0 mt-0.5">
                      <Bot className="w-4 h-4" />
                    </div>
                  )}
                  <div className={`max-w-[85%] sm:max-w-[78%] ${isUser ? 'order-1' : ''}`}>
                    <div
                      className={`rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                        isUser
                          ? 'bg-emerald-600 text-white rounded-br-md shadow-xs'
                          : 'bg-white border border-slate-200 text-slate-800 rounded-bl-md shadow-xs'
                      }`}
                    >
                      {m.content}
                    </div>
                    {!isUser && (
                      <div className="mt-1 px-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleReplyPlayback(m)}
                            disabled={isAudioLoading}
                            aria-label={replyPlaybackLabel(m)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-bold text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 disabled:opacity-60 transition"
                          >
                            {isAudioLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                            {!isAudioLoading && isActiveAudio && playbackStatus === 'playing' && <Pause className="w-3 h-3" />}
                            {!isAudioLoading && isActiveAudio && playbackStatus !== 'playing' && <Play className="w-3 h-3" />}
                            {!isAudioLoading && !isActiveAudio && <Volume2 className="w-3 h-3" />}
                            <span>{replyPlaybackLabel(m)}</span>
                          </button>
                          {isActiveAudio && !isAudioLoading && (
                            <button
                              type="button"
                              onClick={() => handleReplayReply(m)}
                              aria-label="Replay reply"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-bold text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 transition"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Replay</span>
                            </button>
                          )}
                        </div>
                        {m.disclaimer && (
                          <p className="text-[10px] leading-snug text-slate-400">{m.disclaimer}</p>
                        )}
                      </div>
                    )}
                  </div>
                  {isUser && (
                    <div className="w-8 h-8 rounded-xl bg-slate-800 text-white flex items-center justify-center flex-shrink-0 mt-0.5 order-2">
                      <User className="w-4 h-4" />
                    </div>
                  )}
                </div>
              );
            })}

            {loading && (
              <div className="flex items-start gap-2.5 justify-start">
                <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center flex-shrink-0 mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl rounded-bl-md px-4 py-3 shadow-xs flex items-center gap-2 text-xs font-semibold text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                  AgriLink AI is checking your data...
                </div>
              </div>
            )}
          </div>

          {/* Clarification banner (low-confidence / ambiguous speech) */}
          {clarification && (
            <div role="status" className="mx-4 sm:mx-5 mb-3 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="font-semibold">{clarification.message}</p>
                  <p className="mt-0.5 text-amber-800/80">
                    {clarification.transcript
                      ? 'Check or edit the text below, choose a language, or record again before sending.'
                      : 'Choose the spoken language or record again, or type your question below.'}
                  </p>
                  <button
                    type="button"
                    onClick={handleRecordAgain}
                    disabled={loading || isTranscribing || isRecording || isRequesting}
                    className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-1 font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50 transition"
                  >
                    <Mic className="w-3 h-3" />
                    Record again
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Error banner */}
          {shownVoiceError && (
            <div role="alert" className="mx-4 sm:mx-5 mb-3 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="font-semibold">{shownVoiceError}</p>
                {isChatError && lastFailedText && (
                  <button
                    type="button"
                    onClick={() => sendMessage(lastFailedText)}
                    disabled={loading}
                    className="mt-1 inline-flex items-center gap-1 font-bold text-rose-700 hover:underline disabled:opacity-50"
                  >
                    Retry question <ArrowRight className="w-3 h-3" />
                  </button>
                )}
                {!isChatError && (
                  <button
                    type="button"
                    onClick={clearAllErrors}
                    className="mt-1 inline-flex items-center gap-1 font-bold text-rose-700 hover:underline"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Composer */}
          <form onSubmit={handleSubmit} className="border-t border-slate-200 bg-white p-3 sm:p-4">
            {/* Voice toolbar */}
            <div className="mb-2.5 flex flex-wrap items-center gap-2">
              <label htmlFor="ai-copilot-voice-language" className="sr-only">
                Voice language
              </label>
              <select
                id="ai-copilot-voice-language"
                aria-label="Voice language"
                value={voiceLanguage}
                onChange={handleVoiceLanguageChange}
                disabled={isRecording || isTranscribing}
                className="h-9 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 focus:bg-white disabled:opacity-60"
              >
                {VOICE_LANGUAGE_OPTIONS.map((option) => (
                  <option key={option.code} value={option.code}>
                    {voiceLanguageOptionLabel(option)}
                  </option>
                ))}
              </select>

              <button
                ref={micButtonRef}
                type="button"
                onClick={handleToggleRecording}
                disabled={loading || isTranscribing || isRequesting}
                aria-label={isRecording ? 'Stop recording' : 'Start voice recording'}
                aria-pressed={isRecording}
                className={`h-9 inline-flex items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition ${
                  isRecording
                    ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                } disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                {isRecording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>{isRecording ? 'Stop microphone' : 'Speak'}</span>
              </button>

              <button
                type="button"
                onClick={() => updateVoicePreferences({ autoPlay: !autoPlay })}
                aria-pressed={autoPlay}
                aria-label="Auto-play replies"
                className={`h-9 inline-flex items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-bold transition ${
                  autoPlay
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <AudioLines className="w-3.5 h-3.5" />
                <span>Auto-play</span>
              </button>

              <button
                type="button"
                onClick={() => updateVoicePreferences({ muted: !muted })}
                aria-pressed={muted}
                aria-label={muted ? 'Unmute voice playback' : 'Mute voice playback'}
                className={`h-9 inline-flex items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-bold transition ${
                  muted
                    ? 'border-amber-300 bg-amber-50 text-amber-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>{muted ? 'Muted' : 'Sound on'}</span>
              </button>

              {playbackStatus !== 'idle' && (
                <button
                  type="button"
                  onClick={stopPlayback}
                  aria-label="Stop audio"
                  className="h-9 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50 transition"
                >
                  <Square className="w-3 h-3" />
                  <span>Stop audio</span>
                </button>
              )}

              <span className="ml-auto hidden sm:inline-flex items-center gap-1 text-[10px] text-slate-400">
                <Languages className="w-3 h-3" />
                {selectedVoiceLanguage ? selectedVoiceLanguage.native : 'Auto-detect'}
              </span>
            </div>

            {/* Recording / transcription status */}
            {isRecording && (
              <div role="status" aria-live="polite" className="mb-2.5 flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse" />
                <span>Recording… {formatDuration(elapsedMs)} / 01:00</span>
                <span className="text-rose-600/80 font-normal">Speak clearly in your selected language.</span>
                <div className="ml-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={stopRecording}
                    aria-label="Stop and transcribe"
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-rose-700 transition"
                  >
                    <Square className="w-3 h-3" />
                    Stop &amp; transcribe
                  </button>
                  <button
                    type="button"
                    onClick={cancelRecording}
                    aria-label="Cancel recording"
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 transition"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {isTranscribing && (
              <div role="status" aria-live="polite" className="mb-2.5 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                <span>Transcribing your recording…</span>
              </div>
            )}

            <div className="flex items-end gap-2">
              <label htmlFor="ai-copilot-input" className="sr-only">
                Ask AgriLink AI a question
              </label>
              <textarea
                id="ai-copilot-input"
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                rows={1}
                maxLength={MAX_MESSAGE_LENGTH}
                placeholder={`Ask about your ${safeRole === 'farmer' ? 'listings, buyers or market' : safeRole === 'buyer' ? 'suppliers, requirements or orders' : 'platform'}...`}
                disabled={loading}
                className="flex-1 resize-none max-h-32 min-h-[44px] rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 focus:bg-white disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={loading || isTranscribing || !input.trim()}
                aria-label="Send message"
                className="h-11 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed transition shadow-xs flex-shrink-0"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span className="hidden sm:inline">Send</span>
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 mt-2 px-1">
              <span className="text-[10px] text-slate-400">
                Enter to send, Shift+Enter for a new line. {input.length}/{MAX_MESSAGE_LENGTH}
              </span>
              <span className="text-[10px] text-slate-400 inline-flex items-center gap-1">
                <Languages className="w-3 h-3" />
                {languageLabel}
              </span>
            </div>
          </form>
        </section>

        {/* Side panel */}
        <aside className="space-y-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs p-4">
            <div className="flex items-center gap-2 mb-3">
              <MessageSquare className="w-4 h-4 text-emerald-600" />
              <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Suggested questions</h2>
            </div>
            <div className="space-y-2">
              {suggestions.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleSuggestion(q)}
                  disabled={loading}
                  className="w-full text-left px-3 py-2.5 rounded-2xl border border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/60 text-xs font-medium text-slate-700 hover:text-emerald-900 transition disabled:opacity-50 disabled:cursor-not-allowed flex items-start gap-2"
                >
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span>{q}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="bg-emerald-50/70 rounded-3xl border border-emerald-200 p-4">
            <div className="flex items-center gap-2 mb-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <h2 className="text-xs font-bold text-emerald-950 uppercase tracking-wider">Safe by design</h2>
            </div>
            <ul className="space-y-1.5 text-[11px] leading-relaxed text-emerald-900">
              <li>Read-only: the assistant cannot create listings, negotiate, approve orders or move money.</li>
              <li>Only data your account is allowed to see is retrieved, without contact details or API keys.</li>
              <li>Voice recordings are processed in memory and are not saved; text chat history stays in this browser.</li>
              <li>Market prices may be dated, match scores are rule-based, and speech/translation may not be perfect.</li>
              <li>Always confirm important details in the relevant AgriLink screen.</li>
            </ul>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs p-4">
            <div className="flex items-center gap-2 mb-2">
              <Sprout className="w-4 h-4 text-emerald-600" />
              <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Helpful shortcuts</h2>
            </div>
            <div className="flex flex-wrap gap-2">
              {safeRole === 'farmer' && (
                <>
                  <button type="button" onClick={() => onNavigate && onNavigate('farmer-produce')} className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 transition">My Produce</button>
                  <button type="button" onClick={() => onNavigate && onNavigate('farmer-orders')} className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 transition">Orders</button>
                  <button type="button" onClick={() => onNavigate && onNavigate('smart-matching')} className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 transition">Matches</button>
                </>
              )}
              {safeRole === 'buyer' && (
                <>
                  <button type="button" onClick={() => onNavigate && onNavigate('buyer-requirements')} className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 transition">Requirements</button>
                  <button type="button" onClick={() => onNavigate && onNavigate('buyer-matches')} className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 transition">Matched Suppliers</button>
                  <button type="button" onClick={() => onNavigate && onNavigate('buyer-orders')} className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 transition">Orders</button>
                </>
              )}
              {safeRole === 'admin' && (
                <button type="button" onClick={() => onNavigate && onNavigate('admin-dashboard')} className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 transition">Admin Control Room</button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
