import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import api from '../api/axios';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../context/ToastContext';
import Account from '../pages/Account';
import { PrivacyPolicy, TermsOfService, CookiePolicy, RefundPolicy, ContactPage } from '../pages/legal/Policies';

const user = { _id: 'u1', email: 'a@example.com', name: 'Ada', hasPassword: true, isEmailVerified: false, providers: [] };

function renderWithApp(ui) {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>{ui}</ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('Account page', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    localStorage.setItem('token', 't');
    localStorage.setItem('user', JSON.stringify(user));
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/auth/me') return { data: { user } };
      if (url === '/auth/api-keys') return { data: { keys: [] } };
      return { data: {} };
    });
  });

  it('shows the profile, data download and email confirmation options', async () => {
    renderWithApp(<Account />);
    expect(await screen.findByText('a@example.com')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download my data/ })).toBeTruthy();
    expect(screen.getByText('not confirmed yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Delete my account/ })).toBeTruthy();
  });

  it('sends a confirmation email on request', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, sent: true } });
    renderWithApp(<Account />);
    fireEvent.click(await screen.findByRole('button', { name: /Send confirmation email/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/auth/verify-email/resend'));
  });
});

describe('Legal pages', () => {
  beforeEach(() => localStorage.clear());

  it.each([
    ['Privacy Policy', PrivacyPolicy],
    ['Terms of Service', TermsOfService],
    ['Cookie Policy', CookiePolicy],
    ['Refund Policy', RefundPolicy],
    ['Contact & Business Details', ContactPage],
  ])('%s renders with its heading and sets the page title', (title, Page) => {
    renderWithApp(<Page />);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    expect(document.title).toBe(`${title} · FireCrawl`);
    expect(screen.getByText('Skip to main content')).toBeTruthy();
  });
});
