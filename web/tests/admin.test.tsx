import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { AdminPage } from '@/pages/AdminPage';
import { aiOn, makeQueue, makeRun, settle } from './fixtures/ai';
import { mockApi, SHELL_ROUTES } from './fixtures/api';
import { renderPage } from './fixtures/render';

const RESULT = {
  checked: 12,
  closed: 5,
  byRule: {
    admin_login: 2,
    operational_noise: 3,
    low_signal_category: 0,
    reputation_blocklist: 0,
    homelab_service_egress: 0,
    exposed_host_scan: 0,
    ignored_signature: 0,
  },
};

function renderAdmin(path = '/admin', routes: Record<string, unknown> = {}) {
  const api = mockApi({ ...SHELL_ROUTES, 'POST /api/admin/backfill-rule-triage': RESULT, ...routes });
  renderPage(
    <Routes>
      <Route path="/admin" element={<AdminPage />} />
    </Routes>,
    path
  );
  return api;
}

test('running the backfill asks first, then shows the result by rule', async () => {
  const api = renderAdmin();
  await userEvent.click(await screen.findByRole('button', { name: 'Run backfill' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Run backfill' }));
  expect(await screen.findByText('Closed 5 of 12 findings')).toBeInTheDocument();
  expect(screen.getByRole('row', { name: /operational-noise rule\s*3/ })).toBeInTheDocument();
  expect(screen.getByRole('row', { name: /admin-audit-login rule\s*2/ })).toBeInTheDocument();
});

test('?confirm=backfill opens the confirmation without running it', async () => {
  const api = renderAdmin('/admin?confirm=backfill');
  expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  await waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(false));
});

test('a failed backfill toasts the error', async () => {
  const api = renderAdmin();
  api.set('POST /api/admin/backfill-rule-triage', () => [500, { error: 'backfill exploded' }]);
  await userEvent.click(await screen.findByRole('button', { name: 'Run backfill' }));
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Run backfill' }));
  expect(await screen.findByText('backfill exploded')).toBeInTheDocument();
});

test('no AI controls when disabled', async () => {
  const api = renderAdmin();
  await settle();
  expect(api.calls.some((c) => c.url.pathname === '/api/ai/run')).toBe(true);
  expect(screen.queryByText('AI analysis')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Analyze queue' })).toBeNull();
});

test('AI on gives Admin an AI analysis section', async () => {
  renderAdmin('/admin', {
    '/api/ai/run': aiOn(),
    '/api/queue': makeQueue({ count: 2 }),
  });
  expect(await screen.findByText('AI analysis')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Analyze queue' })).toBeEnabled());
});

test.each([
  ['openrouter', 'through OpenRouter'],
  ['litellm', 'through your LiteLLM proxy'],
] as const)('the AI section names the %s provider', async (provider, phrase) => {
  renderAdmin('/admin', { '/api/ai/run': { ...aiOn(), provider, model: 'triage' } });
  expect(await screen.findByText(new RegExp(`to triage ${phrase}, which closes each one`))).toBeInTheDocument();
});

test('admin shows total AI spend', async () => {
  renderAdmin('/admin', { '/api/ai/run': { ...aiOn(), total_cost_usd: 0.1234 } });
  expect(await screen.findByText('Total AI spend: $0.1234')).toBeInTheDocument();
  expect(screen.getByText('No run since the service started.')).toBeInTheDocument();
});

test('admin shows how the last run went', async () => {
  const run = makeRun({
    kind: 'queue',
    started_at: '2026-12-23T10:00:00Z',
    finished_at: new Date().toISOString(),
    total: 4,
    done: 4,
    closed: 2,
    attention: 1,
    failed: 1,
    cost_usd: 0.002,
    first_error: 'out of credits',
  });
  renderAdmin('/admin', { '/api/ai/run': aiOn(run) });
  expect(await screen.findByText('Last run 0m ago: 4 analyzed, 2 closed, 1 need you, 0 rejected, 1 failed · $0.0020')).toBeInTheDocument();
  expect(screen.getByText('out of credits')).toBeInTheDocument();
});

test('config warnings, such as deprecated variables, are shown on Admin', async () => {
  const deprecated = 'OPENROUTER_API_KEY, OPENROUTER_MODEL and OPENROUTER_TIMEOUT_MS are deprecated and will stop working in a future version';
  renderAdmin('/admin', { '/api/config/warnings': { warnings: [deprecated, 'AI_BASE_URL uses http://'] } });
  const title = await screen.findByText('Configuration warnings');
  const card = title.closest('[data-slot="card"]') as HTMLElement;
  const items = within(card).getAllByRole('listitem').map((li) => li.textContent);
  expect(items).toEqual([deprecated, 'AI_BASE_URL uses http://']);
});

test('no config warnings card when there are none', async () => {
  const api = renderAdmin();
  await settle();
  expect(api.calls.some((c) => c.url.pathname === '/api/config/warnings')).toBe(true);
  expect(screen.queryByText('Configuration warnings')).toBeNull();
});
