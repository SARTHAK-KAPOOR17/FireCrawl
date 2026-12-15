import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import api from '../api/axios';
import { ScheduleField } from '../components/ScheduleField';
import { CrawlField, crawlError } from '../components/CrawlField';
import { SelectorPreview } from '../components/SelectorPreview';
import { ForgotPassword } from '../pages/AccountRecovery';
import { AuthProvider } from '../context/AuthContext';

describe('New job settings', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('turns a schedule preset into a cron expression', () => {
    const onChange = vi.fn();
    render(<ScheduleField schedule={null} timezone="UTC" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Schedule'), { target: { value: 'daily' } });
    expect(onChange).toHaveBeenCalledWith('0 9 * * *', 'UTC');
    fireEvent.change(screen.getByLabelText('Schedule'), { target: { value: 'none' } });
    expect(onChange).toHaveBeenLastCalledWith(null, 'UTC');
  });

  it('shows a custom cron input for unknown schedules', () => {
    render(<ScheduleField schedule="30 7 * * 1-5" timezone="UTC" onChange={() => {}} />);
    expect(screen.getByLabelText('Cron expression').value).toBe('30 7 * * 1-5');
  });

  it('requires something to follow when crawling is on', () => {
    expect(crawlError({ enabled: true })).toMatch(/next-page selector/);
    expect(crawlError({ enabled: true, linkSelector: 'a' })).toBeNull();
    expect(crawlError({ enabled: true, sitemap: true })).toBeNull();
    expect(crawlError({ enabled: false })).toBeNull();
  });

  it('reveals crawl options when crawling is switched on', () => {
    const onChange = vi.fn();
    const { rerender } = render(<CrawlField value={null} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText('Follow links (crawl more pages)'));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, maxPages: 100 }));
    rerender(<CrawlField value={{ enabled: true }} onChange={onChange} />);
    expect(screen.getByLabelText(/Next-page selector/)).toBeTruthy();
  });

  it('previews selectors and flags fields that matched nothing', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        preview: {
          ok: true,
          totalMatched: 2,
          records: [
            { title: 'A', price: null },
            { title: 'B', price: null },
          ],
          fieldHits: { title: 2, price: 0 },
        },
      },
    });
    const rules = { selectors: { title: 'h1', price: '.p' }, fieldTypes: {}, itemSelector: 'li', mode: 'static' };
    render(<SelectorPreview urls={['https://shop.example/']} getRules={() => rules} />);
    fireEvent.click(screen.getByRole('button', { name: /Preview/ }));
    await waitFor(() => expect(screen.getByText(/Found 2 records/)).toBeTruthy());
    expect(api.post).toHaveBeenCalledWith('/jobs/preview', { url: 'https://shop.example/', ...rules });
    expect(screen.getByText('price', { selector: 'strong' })).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
  });
});

describe('Password reset request', () => {
  it('shows the same neutral confirmation after submitting', async () => {
    vi.spyOn(api, 'post').mockResolvedValue({ data: { message: 'If an account exists for that email, a reset link is on its way.' } });
    render(
      <MemoryRouter>
        <AuthProvider>
          <ForgotPassword />
        </AuthProvider>
      </MemoryRouter>
    );
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/If an account exists/));
    expect(api.post).toHaveBeenCalledWith('/auth/forgot-password', { email: 'a@example.com' });
  });
});

describe('API errors without a response', () => {
  it('explains that the server could not be reached', async () => {
    const offline = () => Promise.reject(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK', config: {} }));
    const err = await api.get('/auth/me', { adapter: offline }).catch((e) => e);
    expect(err.friendlyMessage).toMatch(/Can't reach the FireCrawl server at http:\/\/localhost:5000/);
    expect(err.friendlyMessage).toContain(window.location.origin);
  });

  it('reports timeouts separately', async () => {
    const slow = () => Promise.reject(Object.assign(new Error('timeout'), { code: 'ECONNABORTED', config: {} }));
    const err = await api.get('/auth/me', { adapter: slow }).catch((e) => e);
    expect(err.friendlyMessage).toMatch(/took too long/);
  });
});
