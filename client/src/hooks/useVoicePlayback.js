import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';

export function useVoicePlayback({ muted = false } = {}) {
  const [activeId, setActiveId] = useState(null);
  const [status, setStatus] = useState('idle'); // idle | loading | playing | paused
  const [error, setError] = useState('');

  const audioRef = useRef(null);
  const cacheRef = useRef(new Map());
  const operationRef = useRef(0);
  const mutedRef = useRef(muted);

  useEffect(() => {
    mutedRef.current = muted;
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  const revokeAll = useCallback(() => {
    for (const entry of cacheRef.current.values()) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // ignore cleanup errors
      }
    }
    cacheRef.current.clear();
  }, []);

  const stopCurrentAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // ignore audio cleanup errors
      }
      audioRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    operationRef.current += 1;
    stopCurrentAudio();
    setActiveId(null);
    setStatus('idle');
  }, [stopCurrentAudio]);

  const clearAudioCache = useCallback(() => {
    operationRef.current += 1;
    stopCurrentAudio();
    revokeAll();
    setActiveId(null);
    setStatus('idle');
    setError('');
  }, [revokeAll, stopCurrentAudio]);

  const playReply = useCallback(async ({ id, text, language, restart = false }) => {
    if (!id || !text) return false;
    setError('');

    // Toggle pause/resume when tapping the active reply again.
    if (!restart && activeId === id && audioRef.current) {
      if (audioRef.current.paused) {
        try {
          await audioRef.current.play();
          setStatus('playing');
          return true;
        } catch {
          setError('Audio playback could not resume. Please tap Play again.');
          return false;
        }
      }
      audioRef.current.pause();
      setStatus('paused');
      return true;
    }

    const seq = operationRef.current + 1;
    operationRef.current = seq;
    stopCurrentAudio();
    setActiveId(id);
    setStatus('loading');

    let entry = cacheRef.current.get(id);
    if (!entry || entry.language !== language || entry.text !== text) {
      try {
        const result = await api.synthesizeVoice({ text, language });
        if (operationRef.current !== seq) return false;
        if (entry) {
          try {
            URL.revokeObjectURL(entry.url);
          } catch {
            // ignore
          }
        }
        const url = URL.createObjectURL(result.blob);
        entry = { url, language, text };
        cacheRef.current.set(id, entry);
      } catch (err) {
        if (operationRef.current === seq) {
          setActiveId(null);
          setStatus('idle');
          setError((err && err.message) || 'Spoken playback is unavailable right now. You can still read the reply.');
        }
        return false;
      }
    }

    if (operationRef.current !== seq) return false;

    const AudioImpl = typeof window !== 'undefined' ? window.Audio : null;
    if (typeof AudioImpl !== 'function') {
      setActiveId(null);
      setStatus('idle');
      setError('Audio playback is not supported in this browser.');
      return false;
    }

    const audio = new AudioImpl(entry.url);
    audioRef.current = audio;
    audio.muted = mutedRef.current;
    audio.onended = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setActiveId(null);
        setStatus('idle');
      }
    };
    audio.onerror = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setActiveId(null);
        setStatus('idle');
        setError('Audio playback failed. Please tap Play to try again.');
      }
    };

    try {
      await audio.play();
      if (operationRef.current !== seq) {
        audio.pause();
        return false;
      }
      setStatus('playing');
      return true;
    } catch {
      if (operationRef.current === seq) {
        audioRef.current = null;
        setActiveId(null);
        setStatus('idle');
        setError('Automatic audio playback was blocked by the browser. Tap Play to listen.');
      }
      return false;
    }
  }, [activeId, stopCurrentAudio]);

  const pause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    setStatus('paused');
  }, []);

  const resume = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    setError('');
    try {
      await audio.play();
      setStatus('playing');
    } catch {
      setError('Audio playback could not resume. Please tap Play again.');
    }
  }, []);

  useEffect(() => {
    return () => {
      operationRef.current += 1;
      const audio = audioRef.current;
      if (audio) {
        audio.onended = null;
        audio.onerror = null;
        try {
          audio.pause();
        } catch {
          // ignore
        }
      }
      audioRef.current = null;
      revokeAll();
    };
  }, [revokeAll]);

  return {
    activeId,
    status,
    error,
    playReply,
    pause,
    resume,
    stop,
    clearAudioCache,
    clearPlaybackError: () => setError('')
  };
}
