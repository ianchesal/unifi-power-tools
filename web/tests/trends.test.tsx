import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TrendsPage } from '@/pages/TrendsPage';
import { SHELL_ROUTES, mockApi } from './fixtures/api';
import { renderPage } from './fixtures/render';

const ROUTES = {
  ...SHELL_ROUTES,
  '/api/stats/activity-over-time': [
    { day: '2026-11-26', category: 'ips', count: 50 },
    { day: '2026-11-27', category: 'ips', count: 75 },
  ],
  '/api/stats/top-signatures': [],
  '/api/stats/top-source-ips': [],
  '/api/stats/severity-distribution': [],
};

test('compares the latest day with the one before', async () => {
  mockApi(ROUTES);
  renderPage(<TrendsPage />);
  expect(await screen.findByText(/\+50% on the day before/)).toBeInTheDocument();
});

test('changing the range refetches the charts for that window', async () => {
  const api = mockApi(ROUTES);
  renderPage(<TrendsPage />);
  await userEvent.click(await screen.findByRole('radio', { name: '24h' }));
  await waitFor(() =>
    expect(api.calls.some((c) => c.url.pathname === '/api/stats/top-signatures' && c.url.searchParams.get('sinceDays') === '1')).toBe(true)
  );
});
