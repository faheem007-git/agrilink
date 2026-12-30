import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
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

beforeEach(() => {
  mockState.auth = { user: { id: 'usr_f1', name: 'Ramesh Kumar' }, role: 'farmer' };
  mockState.language = { language: 'en', currentLanguage: { code: 'en', native: 'English' } };
  vi.restoreAllMocks();
});

describe('AiCopilotPage', () => {
  it('shows a sign-in gate for guests and does not call the API', async () => {
    mockState.auth = { user: null, role: 'guest' };
    const onNavigate = vi.fn();
    const aiSpy = vi.spyOn(api, 'aiChat');

    render(<AiCopilotPage onNavigate={onNavigate} />);

    expect(screen.getByRole('heading', { name: 'AgriLink AI' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Ask AgriLink AI a question/i)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Sign in to continue/i }));
    expect(onNavigate).toHaveBeenCalledWith('auth');
    expect(aiSpy).not.toHaveBeenCalled();
  });

  it('shows farmer suggested questions and buyer-specific questions for buyers', () => {
    const { unmount } = render(<AiCopilotPage />);
    expect(screen.getByRole('button', { name: /Which buyers have open requirements that match my produce\?/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Which farmers currently have tomato available\?/i })).not.toBeInTheDocument();
    unmount();

    mockState.auth = { user: { id: 'usr_b1', name: 'Vikram Mehta' }, role: 'buyer' };
    render(<AiCopilotPage />);
    expect(screen.getByRole('button', { name: /Which farmers currently have tomato available\?/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Why did a supplier match my requirement\? Explain my top match scores\./i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Which of my produce listings are currently available\?/i })).not.toBeInTheDocument();
  });

  it('sends a message with bounded history and renders the Gemini reply', async () => {
    const user = userEvent.setup();
    const aiSpy = vi
      .spyOn(api, 'aiChat')
      .mockResolvedValueOnce({
        success: true,
        data: {
          reply: 'Your tomato listing is available.',
          disclaimer: 'AI guidance based on your data.',
          generatedAt: '2026-12-30T08:00:00.000Z'
        }
      })
      .mockResolvedValueOnce({
        success: true,
        data: { reply: 'Your order is in transit.', disclaimer: 'AI guidance.' }
      });

    render(<AiCopilotPage />);
    const input = screen.getByLabelText(/Ask AgriLink AI a question/i);

    await user.type(input, 'Show my listings');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(aiSpy).toHaveBeenNthCalledWith(1, {
      message: 'Show my listings',
      history: [],
      language: 'en'
    });
    expect(await screen.findByText('Your tomato listing is available.')).toBeInTheDocument();
    expect(screen.getByText('AI guidance based on your data.')).toBeInTheDocument();
    expect(input).toHaveValue('');

    await user.type(input, 'What about my order?');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(aiSpy).toHaveBeenNthCalledWith(2, {
      message: 'What about my order?',
      history: [
        { role: 'user', content: 'Show my listings' },
        { role: 'assistant', content: 'Your tomato listing is available.' }
      ],
      language: 'en'
    });
    expect(await screen.findByText('Your order is in transit.')).toBeInTheDocument();
  });

  it('passes the selected app language to the backend', async () => {
    const user = userEvent.setup();
    mockState.language = { language: 'te', currentLanguage: { code: 'te', native: 'Telugu' } };
    const aiSpy = vi.spyOn(api, 'aiChat').mockResolvedValue({
      success: true,
      data: { reply: 'సమాధానం' }
    });

    render(<AiCopilotPage />);
    await user.type(screen.getByLabelText(/Ask AgriLink AI a question/i), 'నా పంట వివరాలు చెప్పండి');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(aiSpy).toHaveBeenCalledWith(expect.objectContaining({ language: 'te' }));
    expect(await screen.findByText('సమాధానం')).toBeInTheDocument();
  });

  it('shows a loading state while waiting and prevents duplicate sends', async () => {
    const user = userEvent.setup();
    let resolveChat;
    const pending = new Promise((resolve) => {
      resolveChat = resolve;
    });
    vi.spyOn(api, 'aiChat').mockReturnValueOnce(pending);

    render(<AiCopilotPage />);
    const input = screen.getByLabelText(/Ask AgriLink AI a question/i);
    await user.type(input, 'What is the market outlook?');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(screen.getByText(/checking your data/i)).toBeInTheDocument();
    expect(input).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();

    resolveChat({ success: true, data: { reply: 'Outlook ready.' } });
    expect(await screen.findByText('Outlook ready.')).toBeInTheDocument();
  });

  it('shows safe errors, restores the question and supports retry', async () => {
    const user = userEvent.setup();
    const aiSpy = vi
      .spyOn(api, 'aiChat')
      .mockRejectedValueOnce(new Error('Too many AI assistant requests. Please wait a little before trying again.'))
      .mockResolvedValueOnce({ success: true, data: { reply: 'Recovered answer.' } });

    render(<AiCopilotPage />);
    const input = screen.getByLabelText(/Ask AgriLink AI a question/i);
    await user.type(input, 'Show my orders');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Too many AI assistant requests');
    expect(input).toHaveValue('Show my orders');

    await user.click(screen.getByRole('button', { name: /Retry question/i }));
    expect(await screen.findByText('Recovered answer.')).toBeInTheDocument();
    expect(aiSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Show my orders')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not send empty or whitespace-only messages', async () => {
    const user = userEvent.setup();
    const aiSpy = vi.spyOn(api, 'aiChat');

    render(<AiCopilotPage />);
    const sendButton = screen.getByRole('button', { name: 'Send message' });
    expect(sendButton).toBeDisabled();

    const input = screen.getByLabelText(/Ask AgriLink AI a question/i);
    await user.type(input, '   ');
    expect(sendButton).toBeDisabled();

    await user.type(input, '{Enter}');
    expect(aiSpy).not.toHaveBeenCalled();
  });

  it('sends a suggested question, persists chat history and clears it', async () => {
    const user = userEvent.setup();
    const aiSpy = vi.spyOn(api, 'aiChat').mockResolvedValueOnce({
      success: true,
      data: { reply: 'Here are the matching buyer requirements.' }
    });

    render(<AiCopilotPage />);
    const suggestion = screen.getByRole('button', { name: /Which buyers have open requirements that match my produce\?/i });
    await user.click(suggestion);

    expect(aiSpy).toHaveBeenCalledWith({
      message: 'Which buyers have open requirements that match my produce?',
      history: [],
      language: 'en'
    });
    expect(await screen.findByText('Here are the matching buyer requirements.')).toBeInTheDocument();

    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem('agrilink_ai_chat_usr_f1') || '[]');
      expect(stored.some((m) => m.content === 'Here are the matching buyer requirements.')).toBe(true);
    });

    await user.click(screen.getByRole('button', { name: /Clear chat/i }));
    expect(screen.queryByText('Here are the matching buyer requirements.')).not.toBeInTheDocument();
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem('agrilink_ai_chat_usr_f1') || '[]');
      expect(stored).toEqual([]);
    });
  });

  it('loads stored history, caps the history payload before sending and keeps accounts separate', async () => {
    const user = userEvent.setup();
    const stored = Array.from({ length: 20 }, (_, i) => ({
      id: `m${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Message ${i} ${'x'.repeat(120)}`
    }));
    localStorage.setItem('agrilink_ai_chat_usr_f1', JSON.stringify(stored));
    localStorage.setItem('agrilink_ai_chat_usr_b1', JSON.stringify([{ id: 'b1', role: 'user', content: 'Buyer-only stored message' }]));
    const aiSpy = vi.spyOn(api, 'aiChat').mockResolvedValueOnce({ success: true, data: { reply: 'Trimmed history reply.' } });

    render(<AiCopilotPage />);
    expect(screen.getByText(/Message 19/)).toBeInTheDocument();
    expect(screen.queryByText('Buyer-only stored message')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/Ask AgriLink AI a question/i), 'Next question');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    const payload = aiSpy.mock.calls[0][0];
    expect(payload.history.length).toBeLessThanOrEqual(12);
    expect(payload.history.length).toBeGreaterThan(0);
    expect(payload.history[0].role).toBe('user');
    expect(payload.history.reduce((sum, m) => sum + m.content.length, 0)).toBeLessThanOrEqual(12000);
  });
});
