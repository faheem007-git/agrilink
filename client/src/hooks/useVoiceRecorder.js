import { useCallback, useEffect, useRef, useState } from 'react';

const DEFAULT_MAX_DURATION_MS = 60000;

function pickRecorderMimeType(MediaRecorderImpl) {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4'
  ];
  try {
    if (MediaRecorderImpl && typeof MediaRecorderImpl.isTypeSupported === 'function') {
      return candidates.find((type) => MediaRecorderImpl.isTypeSupported(type)) || '';
    }
  } catch {
    // Some browsers throw from isTypeSupported; fall back to the default codec.
  }
  return '';
}

function microphoneErrorMessage(err) {
  const name = err && err.name ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'Microphone permission was denied. Allow microphone access or type your question instead.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found. You can type your question instead.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is busy or unavailable. Close other recording apps or type your question instead.';
  }
  return 'Voice recording could not start. Please type your question instead.';
}

export function useVoiceRecorder({
  maxDurationMs = DEFAULT_MAX_DURATION_MS,
  onRecordingReady
} = {}) {
  const [isRecording, setIsRecording] = useState(false);
  const [isRequesting, setIsRequesting] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState('');

  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const startedAtRef = useRef(0);
  const cancelledRef = useRef(false);
  const disposedRef = useRef(false);
  const callbackRef = useRef(onRecordingReady);

  useEffect(() => {
    callbackRef.current = onRecordingReady;
  }, [onRecordingReady]);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopStreamTracks = useCallback(() => {
    const stream = streamRef.current;
    if (stream && typeof stream.getTracks === 'function') {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore cleanup errors
        }
      }
    }
    streamRef.current = null;
  }, []);

  const cleanup = useCallback(() => {
    clearTimer();
    stopStreamTracks();
    mediaRecorderRef.current = null;
    chunksRef.current = [];
    setIsRecording(false);
    setIsRequesting(false);
  }, [clearTimer, stopStreamTracks]);

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        cleanup();
      }
    }
  }, [cleanup]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        cleanup();
      }
    } else {
      cleanup();
    }
    setElapsedMs(0);
  }, [cleanup]);

  const startRecording = useCallback(async () => {
    if (isRequesting || isRecording) return false;
    setError('');
    cancelledRef.current = false;
    setElapsedMs(0);

    const mediaDevices = navigator && navigator.mediaDevices;
    const MediaRecorderImpl = typeof window !== 'undefined' ? window.MediaRecorder : undefined;
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function' || typeof MediaRecorderImpl !== 'function') {
      setError('Voice recording is not supported in this browser. Please type your question instead.');
      return false;
    }

    setIsRequesting(true);
    let stream;
    try {
      stream = await mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (err) {
      if (!disposedRef.current) {
        setError(microphoneErrorMessage(err));
        setIsRequesting(false);
      }
      return false;
    }

    if (disposedRef.current) {
      if (stream && typeof stream.getTracks === 'function') {
        stream.getTracks().forEach((track) => track.stop());
      }
      return false;
    }

    streamRef.current = stream;
    const mimeType = pickRecorderMimeType(MediaRecorderImpl);
    let recorder;
    try {
      recorder = mimeType
        ? new MediaRecorderImpl(stream, { mimeType })
        : new MediaRecorderImpl(stream);
    } catch {
      stopStreamTracks();
      setIsRequesting(false);
      setError('Voice recording could not start in this browser. Please type your question instead.');
      return false;
    }

    mediaRecorderRef.current = recorder;
    chunksRef.current = [];

    recorder.ondataavailable = (event) => {
      if (event && event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      if (!disposedRef.current) {
        setError('Voice recording failed. Please try again or type your question instead.');
      }
      cleanup();
      setElapsedMs(0);
    };

    recorder.onstop = () => {
      clearTimer();
      stopStreamTracks();
      const elapsed = Math.min(maxDurationMs, Math.max(0, Date.now() - startedAtRef.current));
      const chunks = chunksRef.current;
      chunksRef.current = [];
      mediaRecorderRef.current = null;
      setIsRecording(false);
      setIsRequesting(false);
      setElapsedMs(0);

      if (disposedRef.current) return;
      if (cancelledRef.current) {
        cancelledRef.current = false;
        return;
      }

      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
      if (!blob.size || elapsed < 250) {
        setError('No audio was recorded. Please try again or type your question instead.');
        return;
      }
      if (typeof callbackRef.current === 'function') {
        callbackRef.current({
          blob,
          durationMs: elapsed,
          mimeType: blob.type || mimeType || 'audio/webm'
        });
      }
    };

    try {
      recorder.start();
    } catch {
      cleanup();
      setError('Voice recording could not start in this browser. Please type your question instead.');
      return false;
    }

    startedAtRef.current = Date.now();
    setIsRecording(true);
    setIsRequesting(false);

    timerRef.current = setInterval(() => {
      const elapsed = Date.now() - startedAtRef.current;
      if (elapsed >= maxDurationMs) {
        setElapsedMs(maxDurationMs);
        stopRecording();
      } else {
        setElapsedMs(elapsed);
      }
    }, 200);

    return true;
  }, [cleanup, clearTimer, isRecording, isRequesting, maxDurationMs, stopRecording, stopStreamTracks]);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      cancelledRef.current = true;
      clearTimer();
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore cleanup errors
        }
      }
      stopStreamTracks();
    };
  }, [clearTimer, stopStreamTracks]);

  return {
    isRecording,
    isRequesting,
    elapsedMs,
    error,
    startRecording,
    stopRecording,
    cancelRecording,
    clearError: () => setError('')
  };
}
