import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AiCopilotPage } from './AiCopilotPage';
import { api } from '../../services/api';

const mockState = vi.hoisted(() => ({
  auth: { user: { id: 'usr_f1', name: 'Ramesh Kumar' }, role: 'farmer' },
  language: { language: 'en', currentLanguage: { code: 'en', native: 'English' } }
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => mockState.auth
}));

vi.mock('../../context/LanguageContext', () => ({
  useLanguage: () => mockState.language
}));

class FakeMediaRecorder {
  static instances = [];
  static isTypeSupported = vi.fn(() => true);

  constructor(stream, options = {}) {
    this.stream = stream;
    this.mimeType = options.mimeType || 'audio/webm';
    this.state = 'inactive';
    this.ondataavailable = null;
    this.onerror = null;
    this.onstop = null;
    FakeMediaRecorder.instances.push(this);
  }

  start() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    if (this.ondataavailable) {
      this.ondataavailable({
        data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType })
      });
    }
    if (this.onstop) this.onstop();
  }
}

class FakeAudio {
  static instances = [];

  constructor(src) {
    this.src = src;
    this.paused = true;
    this.muted = false;
    this.currentTime = 0;
    FakeAudio.instances.push(this);
  }

  play() {
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
  }
}

let originalMediaDevices;
let originalMediaRecorder;
let originalAudio;
let originalCreateObjectURL;
let originalRevokeObjectURL;
let trackStop;
let getUserMedia;
let currentNow;

function installBrowserMocks() {
  trackStop = vi.fn();
  getUserMedia = vi.fn().mockResolvedValue({
    getTracks: () => [{ stop: trackStop }]
  });
  originalMediaDevices = navigator.mediaDevices;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia }
  });
  originalMediaRecorder = window.MediaRecorder;
  window.MediaRecorder = FakeMediaRecorder;
  originalAudio = window.Audio;
  window.Audio = FakeAudio;
  originalCreateObjectURL = URL.createObjectURL;
  originalRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = vi.fn(() => 'blob:mock-voice-audio');
  URL.revokeObjectURL = vi.fn();

  currentNow = 1000000;
  vi.spyOn(Date, 'now').mockImplementation(() => currentNow);
}

function restoreBrowserMocks() {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: originalMediaDevices
  });
  window.MediaRecorder = originalMediaRecorder;
  window.Audio = originalAudio;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
}

function advanceClock(ms) {
  currentNow += ms;
}

async function recordAndStop(user) {
  await user.click(screen.getByRole('button', { name: 'Start voice recording' }));
  await screen.findByText(/Recording…/);
  advanceClock(1400);
  await user.click(screen.getByRole('button', { name: 'Stop and transcribe' }));
}

beforeEach(() => {
  mockState.auth = { user: { id: 'usr_f1', name: 'Ramesh Kumar' }, role: 'farmer' };
  mockState.language = { language: 'en', currentLanguage: { code: 'en', native: 'English' } };
  FakeMediaRecorder.instances = [];
  FakeAudio.instances = [];
  installBrowserMocks();
});

afterEach(() => {
  restoreBrowserMocks();
  vi.restoreAllMocks();
});

describe('AiCopilotPage voice experience', () => {
  it('offers Auto plus all seven languages and sends multipart audio with the selected language', async () => {
    const user = userEvent.setup();
    const transcribeSpy = vi.spyOn(api, 'transcribeVoice').mockResolvedValue({
      success: true,
      data: {
        transcript: 'టమోటా ధర ఎంత?',
        requestedLanguage: 'te',
        detectedLanguage: 'te',
        language: 'te',
        mixedLanguage: false,
        mixedLanguages: [],
        needsClarification: false,
        clarificationReason: null,
        provider: 'mock-stt'
      }
    });
    const aiSpy = vi.spyOn(api, 'aiChat').mockResolvedValue({
      success: true,
      data: { reply: 'టమోటా ధర ₹24 కిలోకు ఉంది.' }
    });

    render(<AiCopilotPage />);
    const select = screen.getByLabelText('Voice language');
    const options = Array.from(select.querySelectorAll('option')).map((o) => o.value);
    expect(options).toEqual(['auto', 'en', 'hi', 'te', 'ta', 'mr', 'ml', 'kn']);
    expect(select).toHaveValue('en');

    await user.selectOptions(select, 'te');
    expect(select).toHaveValue('te');
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem('agrilink_ai_voice_usr_f1') || '{}');
      expect(stored.language).toBe('te');
    });

    await recordAndStop(user);

    await waitFor(() => expect(transcribeSpy).toHaveBeenCalledTimes(1));
    const formData = transcribeSpy.mock.calls[0][0];
    expect(formData.get('language')).toBe('te');
    expect(Number(formData.get('durationMs'))).toBeGreaterThanOrEqual(1000);
    const audioFile = formData.get('audio');
    expect(audioFile).toBeTruthy();
    expect(audioFile.name).toMatch(/^recording\.webm$/);

    await waitFor(() => expect(aiSpy).toHaveBeenCalledTimes(1));
    expect(aiSpy).toHaveBeenCalledWith(expect.objectContaining({
      message: 'టమోటా ధర ఎంత?',
      language: 'te'
    }));
    expect(await screen.findByText('టమోటా ధర ₹24 కిలోకు ఉంది.')).toBeInTheDocument();
    expect(trackStop).toHaveBeenCalled();
  });

  it('auto-detect passes the detected language to the AI and preserves mixed-language text', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'transcribeVoice').mockResolvedValue({
      success: true,
      data: {
        transcript: 'టమాటో price ఎంత undi?',
        requestedLanguage: 'auto',
        detectedLanguage: 'te',
        language: 'te',
        mixedLanguage: true,
        mixedLanguages: ['te', 'en'],
        needsClarification: false,
        clarificationReason: null,
        provider: 'mock-stt'
      }
    });
    const aiSpy = vi.spyOn(api, 'aiChat').mockResolvedValue({
      success: true,
      data: { reply: 'టమాటో ధర ₹24/kg ఉంది.' }
    });

    render(<AiCopilotPage />);
    await user.selectOptions(screen.getByLabelText('Voice language'), 'auto');
    await recordAndStop(user);

    await waitFor(() => expect(aiSpy).toHaveBeenCalledTimes(1));
    expect(aiSpy.mock.calls[0][0]).toEqual(expect.objectContaining({
      message: 'టమాటో price ఎంత undi?',
      language: 'te'
    }));
    expect(await screen.findByText('టమాటో ధర ₹24/kg ఉంది.')).toBeInTheDocument();
  });

  it('shows clarification instead of auto-sending and lets the user edit before sending', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'transcribeVoice').mockResolvedValue({
      success: true,
      data: {
        transcript: 'నమస్కారం మీరు ఎలా ఉన్నారు',
        requestedLanguage: 'auto',
        detectedLanguage: 'hi',
        language: 'hi',
        mixedLanguage: false,
        mixedLanguages: [],
        needsClarification: true,
        clarificationReason: 'language_mismatch',
        provider: 'mock-stt'
      }
    });
    const aiSpy = vi.spyOn(api, 'aiChat').mockResolvedValue({
      success: true,
      data: { reply: 'Edited reply.' }
    });

    render(<AiCopilotPage />);
    await user.selectOptions(screen.getByLabelText('Voice language'), 'auto');
    await recordAndStop(user);

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent(/did not match the detected language/i);
    expect(screen.getByRole('button', { name: /Record again/i })).toBeInTheDocument();
    const input = screen.getByLabelText(/Ask AgriLink AI a question/i);
    expect(input).toHaveValue('నమస్కారం మీరు ఎలా ఉన్నారు');
    expect(aiSpy).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'నమస్కారం, ధర చెప్పండి');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => expect(aiSpy).toHaveBeenCalledTimes(1));
    expect(aiSpy.mock.calls[0][0]).toEqual(expect.objectContaining({
      message: 'నమస్కారం, ధర చెప్పండి',
      language: 'auto'
    }));
    expect(await screen.findByText('Edited reply.')).toBeInTheDocument();
  });

  it('does not downgrade a valid transcript because of an uncalibrated provider score', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'transcribeVoice').mockResolvedValue({
      success: true,
      data: {
        transcript: 'Show my produce',
        requestedLanguage: 'en',
        detectedLanguage: 'en',
        language: 'en',
        mixedLanguage: false,
        mixedLanguages: [],
        needsClarification: false,
        clarity: 0.01,
        confidence: 0.01,
        provider: 'mock-stt'
      }
    });
    const aiSpy = vi.spyOn(api, 'aiChat').mockResolvedValue({
      success: true,
      data: { reply: 'You have two active listings.' }
    });

    render(<AiCopilotPage />);
    await recordAndStop(user);

    expect(await screen.findByText('You have two active listings.')).toBeInTheDocument();
    expect(aiSpy).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Show my produce',
      language: 'en'
    }));
    expect(screen.queryByRole('button', { name: /Record again/i })).not.toBeInTheDocument();
  });

  it('handles missing voice configuration safely while text chat remains usable', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'transcribeVoice').mockRejectedValue(
      new Error('Voice transcription is not configured on this server. Contact the administrator.')
    );
    const aiSpy = vi.spyOn(api, 'aiChat').mockResolvedValue({
      success: true,
      data: { reply: 'Text fallback works.' }
    });

    render(<AiCopilotPage />);
    await recordAndStop(user);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Voice transcription is not configured on this server.');
    await user.click(screen.getByRole('button', { name: /Dismiss/i }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/Ask AgriLink AI a question/i), 'Show orders');
    await user.click(screen.getByRole('button', { name: 'Send message' }));
    expect(aiSpy).toHaveBeenCalledWith(expect.objectContaining({ message: 'Show orders' }));
    expect(await screen.findByText('Text fallback works.')).toBeInTheDocument();
  });

  it('shows a safe message when microphone permission is denied', async () => {
    const user = userEvent.setup();
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const transcribeSpy = vi.spyOn(api, 'transcribeVoice');

    render(<AiCopilotPage />);
    await user.click(screen.getByRole('button', { name: 'Start voice recording' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Microphone permission was denied/i);
    expect(transcribeSpy).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Ask AgriLink AI a question/i)).toBeEnabled();
  });

  it('allows another recording attempt after clarification using the selected language', async () => {
    const user = userEvent.setup();
    const transcribeSpy = vi.spyOn(api, 'transcribeVoice')
      .mockResolvedValueOnce({
        success: true,
        data: {
          transcript: '',
          requestedLanguage: 'kn',
          detectedLanguage: null,
          language: null,
          mixedLanguage: false,
          mixedLanguages: [],
          needsClarification: true,
          clarificationReason: 'unclear_transcript',
          provider: 'mock-stt'
        }
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          transcript: 'ನನ್ನ ಆದೇಶ ಸ್ಥಿತಿ ಏನು?',
          requestedLanguage: 'kn',
          detectedLanguage: 'kn',
          language: 'kn',
          mixedLanguage: false,
          mixedLanguages: [],
          needsClarification: false,
          clarificationReason: null,
          provider: 'mock-stt'
        }
      });
    vi.spyOn(api, 'aiChat').mockResolvedValue({
      success: true,
      data: { reply: 'ನಿಮ್ಮ ಆದೇಶ ರವಾನೆಯಲ್ಲಿದೆ.' }
    });

    render(<AiCopilotPage />);
    await user.selectOptions(screen.getByLabelText('Voice language'), 'kn');
    await recordAndStop(user);

    expect(await screen.findByRole('button', { name: /Record again/i })).toBeInTheDocument();
    expect(transcribeSpy).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Record again/i }));
    await screen.findByText(/Recording…/);
    advanceClock(1200);
    await user.click(screen.getByRole('button', { name: 'Stop and transcribe' }));

    await waitFor(() => expect(transcribeSpy).toHaveBeenCalledTimes(2));
    expect(transcribeSpy.mock.calls[1][0].get('language')).toBe('kn');
    expect(await screen.findByText('ನಿಮ್ಮ ಆದೇಶ ರವಾನೆಯಲ್ಲಿದೆ.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record again/i })).not.toBeInTheDocument();
  });

  it('plays, pauses, resumes, replays, stops and cleans up synthesized reply audio', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'aiChat').mockResolvedValue({
      success: true,
      data: { reply: 'Here is your market insight.' }
    });
    const synthSpy = vi.spyOn(api, 'synthesizeVoice').mockResolvedValue({
      blob: new Blob(['ID3mock-audio'], { type: 'audio/mpeg' }),
      contentType: 'audio/mpeg',
      language: 'en'
    });

    const { unmount } = render(<AiCopilotPage />);
    await user.type(screen.getByLabelText(/Ask AgriLink AI a question/i), 'Tomato outlook');
    await user.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByText('Here is your market insight.')).toBeInTheDocument();
    expect(synthSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Play reply aloud' }));
    await waitFor(() => expect(synthSpy).toHaveBeenCalledTimes(1));
    expect(synthSpy).toHaveBeenCalledWith({ text: 'Here is your market insight.', language: 'en' });
    expect(await screen.findByRole('button', { name: 'Pause reply' })).toBeInTheDocument();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(FakeAudio.instances[0].paused).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Pause reply' }));
    expect(await screen.findByRole('button', { name: 'Resume reply' })).toBeInTheDocument();
    expect(FakeAudio.instances[0].paused).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Resume reply' }));
    expect(await screen.findByRole('button', { name: 'Pause reply' })).toBeInTheDocument();
    expect(FakeAudio.instances[0].paused).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Replay reply' }));
    await waitFor(() => expect(FakeAudio.instances).toHaveLength(2));
    expect(FakeAudio.instances[1].paused).toBe(false);
    expect(synthSpy).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Stop audio' }));
    expect(await screen.findByRole('button', { name: 'Play reply aloud' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop audio' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Clear chat/i }));
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-voice-audio'));
    unmount();
  });

  it('supports auto-play and mute preferences and revokes blob URLs on unmount', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'aiChat').mockResolvedValue({
      success: true,
      data: { reply: 'Auto played reply.' }
    });
    const synthSpy = vi.spyOn(api, 'synthesizeVoice').mockResolvedValue({
      blob: new Blob(['ID3mock-audio'], { type: 'audio/mpeg' }),
      contentType: 'audio/mpeg',
      language: 'en'
    });

    const { unmount } = render(<AiCopilotPage />);
    const autoPlayButton = screen.getByRole('button', { name: 'Auto-play replies' });
    const muteButton = screen.getByRole('button', { name: 'Mute voice playback' });
    expect(autoPlayButton).toHaveAttribute('aria-pressed', 'false');
    expect(muteButton).toHaveAttribute('aria-pressed', 'false');

    await user.click(muteButton);
    expect(screen.getByRole('button', { name: 'Unmute voice playback' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(autoPlayButton);
    expect(autoPlayButton).toHaveAttribute('aria-pressed', 'true');

    await user.type(screen.getByLabelText(/Ask AgriLink AI a question/i), 'Hello');
    await user.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByText('Auto played reply.')).toBeInTheDocument();
    expect(synthSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Unmute voice playback' }));
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem('agrilink_ai_voice_usr_f1') || '{}');
      expect(stored).toEqual({ language: 'en', autoPlay: true, muted: false });
    });

    await user.type(screen.getByLabelText(/Ask AgriLink AI a question/i), 'Second question');
    await user.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(synthSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: 'Pause reply' })).toBeInTheDocument();
    expect(FakeAudio.instances[0].muted).toBe(false);

    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-voice-audio');
  });
});
