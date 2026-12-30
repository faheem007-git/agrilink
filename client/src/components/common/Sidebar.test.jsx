import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Sidebar } from './Sidebar';

const mockState = vi.hoisted(() => ({
  auth: {
    role: 'farmer',
    farmer: { verified_status: 'VERIFIED' },
    organization: null,
    user: { name: 'Ramesh Kumar', avatar_url: null }
  },
  language: {
    language: 'en',
    t: (path, fallback) => fallback || path
  }
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => mockState.auth
}));

vi.mock('../../context/LanguageContext', () => ({
  useLanguage: () => mockState.language
}));

describe('Sidebar AgriLink AI navigation entry', () => {
  it('shows AgriLink AI for farmer, buyer and admin and navigates to ai-copilot', async () => {
    for (const role of ['farmer', 'buyer', 'admin']) {
      mockState.auth = {
        role,
        farmer: role === 'farmer' ? { verified_status: 'VERIFIED' } : null,
        organization: role === 'buyer' ? { verified_status: 'VERIFIED' } : null,
        user: { name: 'Test User', avatar_url: null }
      };
      const onNavigate = vi.fn();
      const { unmount } = render(<Sidebar currentView="ai-copilot" onNavigate={onNavigate} />);

      const aiButton = screen.getByRole('button', { name: /AgriLink AI/i });
      expect(aiButton).toBeInTheDocument();
      await userEvent.click(aiButton);
      expect(onNavigate).toHaveBeenCalledWith('ai-copilot');
      unmount();
    }
  });
});
