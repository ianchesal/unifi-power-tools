import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router';
import { OverviewPage } from '@/pages/OverviewPage';
import { SHELL_ROUTES, mockApi } from './fixtures/api';
import { makeFinding } from './fixtures/finding';
import { renderPage } from './fixtures/render';

vi.mock('@/clipboard', () => ({ copyText: vi.fn(async () => true) }));

const ROUTES = {
  ...SHELL_ROUTES,
  '/api/findings-summary': { attention: 3, triaging: 4, closed_last_7d: { rule: 1, ai: 2, human: 0, system: 0 } },
  '/api/stats/activity-over-time': [
    { day: '2026-11-26', category: 'ips', count: 50 },
    { day: '2026-11-27', category: 'ips', count: 75 },
  ],
  '/api/stats/top-signatures': [],
  '/api/stats/top-source-ips': [],
  '/api/stats/severity-distribution': [],
  '/api/findings': Array.from({ length: 7 }, (_, i) => makeFinding({ id: i + 1, entity_key: `192.0.2.${i + 1}` })),
};

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

function renderOverview() {
  return renderPage(
    <Routes>
      <Route path="/" element={<OverviewPage />} />
      <Route path="*" element={<Where />} />
    </Routes>
  );
}

const kpi = (label: string) => screen.getByRole('link', { name: new RegExp(label) });

test('KPIs show counts and the closed split', async () => {
  mockApi(ROUTES);
  renderOverview();
  await waitFor(() => expect(kpi('Needs attention').textContent).toMatch(/(^|\D)3$/));
  expect(await screen.findByText('rule 1 · AI 2 · human 0')).toBeInTheDocument();
  expect(await screen.findByText('+50% vs prior day')).toBeInTheDocument();
});

test('the attention KPI links to the findings attention tab', async () => {
  mockApi(ROUTES);
  renderOverview();
  await userEvent.click(await screen.findByRole('link', { name: /Needs attention/ }));
  expect(screen.getByTestId('where')).toHaveTextContent('/findings?tab=attention');
});

test('an empty queue shows the last analysis line', async () => {
  mockApi(ROUTES);
  renderOverview();
  expect(await screen.findByText(/Queue empty · no AI analysis yet/)).toBeInTheDocument();
});

test('a non-empty queue offers to copy the triage command', async () => {
  const { copyText } = await import('@/clipboard');
  mockApi({ ...ROUTES, '/api/queue': { count: 2, oldest_created_at: new Date().toISOString(), last_answered_at: null } });
  renderOverview();
  await userEvent.click(await screen.findByRole('button', { name: /Copy command/ }));
  expect(copyText).toHaveBeenCalledWith('/mcp__unifi-power-tools__triage');
  expect(await screen.findByText('Copied')).toBeInTheDocument();
});

test('attention panel lists at most five and links to all', async () => {
  mockApi(ROUTES);
  renderOverview();
  const panel = await screen.findByRole('region', { name: 'Needs attention' });
  await waitFor(() => expect(within(panel).getAllByRole('link', { name: /192\.0\.2\./ })).toHaveLength(5));
  expect(within(panel).getByRole('link', { name: 'View all' })).toHaveAttribute('href', '/findings?tab=attention');
});

test('clicking an attention row opens that finding', async () => {
  mockApi(ROUTES);
  renderOverview();
  const panel = await screen.findByRole('region', { name: 'Needs attention' });
  await userEvent.click(await within(panel).findByRole('link', { name: /192\.0\.2\.2\b/ }));
  expect(screen.getByTestId('where')).toHaveTextContent('/findings/2');
});

test('changing the range refetches the charts for that window', async () => {
  const api = mockApi(ROUTES);
  renderOverview();
  await userEvent.click(await screen.findByRole('radio', { name: '24h' }));
  await waitFor(() =>
    expect(api.calls.some((c) => c.url.pathname === '/api/stats/top-signatures' && c.url.searchParams.get('sinceDays') === '1')).toBe(true)
  );
});
