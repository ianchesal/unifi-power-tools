import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FindingView } from '@/findings/FindingView';
import type { Finding } from '@/types';
import { aiOn, running, settle } from './fixtures/ai';
import { mockApi, SHELL_ROUTES } from './fixtures/api';
import { makeAnalysis, makeFinding } from './fixtures/finding';
import { renderPage } from './fixtures/render';

const titles = new Map([[3, 'Plex on tranquility']]);

function open(f: Finding, onChanged = vi.fn()) {
  renderPage(<FindingView finding={f} entryTitles={titles} onChanged={onChanged} />);
  return { onChanged };
}

const routes = { '/api/findings/1/history': [], '/api/findings/1/activity': [] };

test('a current recommendation shows risk, headline, action, relied-on and reasoning', async () => {
  mockApi(routes);
  open(makeFinding({ latest_analysis: makeAnalysis({ cited_entries: '[3,8]' }) }));
  expect(screen.getByText('Medium risk')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Outbound scan from a LAN host' })).toBeInTheDocument();
  expect(screen.getByText('What to do')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Plex on tranquility' })).toHaveAttribute('href', '/playbook#entry-3');
  expect(screen.getByRole('link', { name: 'entry #8' })).toHaveAttribute('href', '/playbook#entry-8');
  expect(screen.getByText('full reasoning')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Re-analyze' })).toBeNull();
});

test('a human decision after the analysis shows the fallback and Re-analyze', async () => {
  mockApi(routes);
  open(makeFinding({ last_triaged_at: '2026-11-27T12:00:00Z', latest_reopen_note: 'still scanning' }));
  expect(screen.getByRole('heading', { name: 'Reopened, no AI recommendation yet' })).toBeInTheDocument();
  expect(screen.getByText('“still scanning”')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Re-analyze' })).toBeInTheDocument();
});

test('Handled posts a close with the note and reports success', async () => {
  const api = mockApi({ ...routes, 'POST /api/findings/1/close': { ok: true } });
  const { onChanged } = open(makeFinding());
  await userEvent.click(await screen.findByRole('button', { name: 'Handled' }));
  await userEvent.type(screen.getByPlaceholderText('What did you do?'), 'blocked it');
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ kind: 'handled', note: 'blocked it' });
  expect(await screen.findByText('Marked handled')).toBeInTheDocument();
});

test('Not a concern with a blank note sends no note key', async () => {
  const api = mockApi({ ...routes, 'POST /api/findings/1/close': { ok: true } });
  open(makeFinding());
  await userEvent.click(await screen.findByRole('button', { name: 'Not a concern' }));
  expect(screen.getByPlaceholderText("Why isn't this a concern?")).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ kind: 'not_concern' }));
});

test('This was wrong needs a note and posts a reopen', async () => {
  const api = mockApi({ ...routes, 'POST /api/findings/1/reopen': { ok: true } });
  open(makeFinding({ status: 'closed', closed_by: 'rule', closed_reason: 'operational noise' }));
  await userEvent.click(await screen.findByRole('button', { name: 'This was wrong' }));
  const confirm = screen.getByRole('button', { name: 'Confirm' });
  expect(confirm).toBeDisabled();
  await userEvent.type(screen.getByPlaceholderText('What did the AI or rule get wrong?'), 'not noise');
  await userEvent.click(confirm);
  await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')?.url.pathname).toBe('/api/findings/1/reopen'));
  expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ note: 'not noise' });
});

test('a closed finding can be re-analyzed', async () => {
  const api = mockApi({ ...routes, 'POST /api/findings/1/reanalyze': { ok: true } });
  open(makeFinding({ status: 'closed', closed_by: 'ai' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Re-analyze' }));
  await waitFor(() => expect(api.calls.some((c) => c.url.pathname === '/api/findings/1/reanalyze')).toBe(true));
});

test('a triaging finding has no actions', async () => {
  mockApi(routes);
  open(makeFinding({ status: 'triaging', latest_analysis: null }));
  expect(screen.queryByRole('button', { name: /Handled|Not a concern|This was wrong|Re-analyze/ })).toBeNull();
});

test('a failed action toasts the server message and reloads the list', async () => {
  mockApi({ ...routes, 'POST /api/findings/1/close': () => [409, { error: 'already closed' }] });
  const { onChanged } = open(makeFinding());
  await userEvent.click(await screen.findByRole('button', { name: 'Handled' }));
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(await screen.findByText('Finding #1: already closed')).toBeInTheDocument();
  expect(onChanged).toHaveBeenCalled();
});

test('raw events and history are open on the page', async () => {
  mockApi({
    '/api/findings/1/history': [{ id: 1, finding_id: 1, at: '2026-11-27T09:00:00Z', kind: 'created', actor: 'system', summary: 'Created', note: null }],
    '/api/findings/1/activity': [
      { id: 5, received_at: '2026-11-27T09:00:00Z', category: 'ips', severity: 3, source_ip: '192.0.2.10', dest_ip: '198.51.100.1', action: 'blocked', signature: 'ET SCAN', message: null, raw: 'CEF:0|x UNIFIreference=https://example.test/r' },
    ],
  });
  open(makeFinding());
  expect(await screen.findByText('Created')).toBeInTheDocument();
  expect(await screen.findByText('192.0.2.10 → 198.51.100.1')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Reference/ })).toHaveAttribute('href', 'https://example.test/r');
});

test('final-I3: a triaging finding with a pending recheck says so on the page', async () => {
  mockApi({ ...routes, '/api/analysis-requests': [{ finding_id: 1, is_recheck: 1 }] });
  open(makeFinding({ status: 'triaging', latest_analysis: null }));
  expect(await screen.findByText('Recheck')).toBeInTheDocument();
});

const pending = [{ id: 7, finding_id: 1, is_recheck: 0 }];
const triaging = () => makeFinding({ status: 'triaging', latest_analysis: null });
const posts = (api: ReturnType<typeof mockApi>) => api.calls.filter((c) => c.method === 'POST').map((c) => [c.url.pathname, c.body]);

test('no AI controls when disabled on a triaging finding', async () => {
  const api = mockApi({ ...routes, '/api/analysis-requests': pending, '/api/ai/run': SHELL_ROUTES['/api/ai/run'] });
  open(triaging());
  await settle();
  expect(api.calls.some((c) => c.url.pathname === '/api/ai/run')).toBe(true);
  expect(screen.queryByRole('button', { name: 'Analyze now' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Your decision' })).toBeNull();
});

test('Analyze now on a triaging finding runs its pending request', async () => {
  const api = mockApi({
    ...routes,
    '/api/analysis-requests': pending,
    '/api/ai/run': aiOn(),
    'POST /api/ai/run': () => [202, running({ kind: 'single', request_id: 7, total: 1 })],
  });
  open(triaging());
  await userEvent.click(await screen.findByRole('button', { name: 'Analyze now' }));
  expect(await screen.findByRole('button', { name: 'Analyzing…' })).toBeDisabled();
  expect(posts(api)).toEqual([['/api/ai/run', { request_id: 7 }]]);
});

test('a triaging finding with no pending request has no Analyze now', async () => {
  const api = mockApi({ ...routes, '/api/analysis-requests': [{ id: 9, finding_id: 2, is_recheck: 0 }], '/api/ai/run': aiOn() });
  open(triaging());
  await settle();
  expect(api.calls.some((c) => c.url.pathname === '/api/analysis-requests')).toBe(true);
  expect(screen.queryByRole('button', { name: 'Analyze now' })).toBeNull();
});

test('Re-analyze with AI on queues then analyzes', async () => {
  const api = mockApi({
    ...routes,
    '/api/ai/run': aiOn(),
    'POST /api/findings/1/reanalyze': { pending_request_id: 7 },
    'POST /api/ai/run': () => [202, running({ kind: 'single', request_id: 7, total: 1 })],
  });
  const { onChanged } = open(makeFinding({ status: 'closed', closed_by: 'ai' }));
  await settle();
  await userEvent.click(screen.getByRole('button', { name: 'Re-analyze' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(posts(api)).toEqual([
    ['/api/findings/1/reanalyze', {}],
    ['/api/ai/run', { request_id: 7 }],
  ]);
});

test('Re-analyze during a run leaves the request queued and says so', async () => {
  const api = mockApi({
    ...routes,
    '/api/ai/run': aiOn(),
    'POST /api/findings/1/reanalyze': { pending_request_id: 7 },
    'POST /api/ai/run': () => [409, { error: 'a run is already in progress' }],
  });
  open(makeFinding({ status: 'closed', closed_by: 'ai' }));
  await settle();
  await userEvent.click(screen.getByRole('button', { name: 'Re-analyze' }));
  expect(await screen.findByText('Queued: a run is in progress, press Analyze now when it finishes')).toBeInTheDocument();
  expect(screen.queryByText('A run is already in progress')).toBeNull();
  expect(posts(api).map(([path]) => path)).toEqual(['/api/findings/1/reanalyze', '/api/ai/run']);
});

test('Analyze now on a request already answered says so and refreshes', async () => {
  let rows = pending;
  mockApi({
    ...routes,
    '/api/analysis-requests': () => rows,
    '/api/ai/run': aiOn(),
    'POST /api/ai/run': () => {
      rows = [];
      return [409, { error: 'request is not pending' }];
    },
  });
  open(triaging());
  await userEvent.click(await screen.findByRole('button', { name: 'Analyze now' }));
  expect(await screen.findByText('Already decided — refreshing')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Analyze now' })).toBeNull());
  expect(screen.queryByText('A run is already in progress')).toBeNull();
});

test('verdict shows its model and cost', async () => {
  mockApi(routes);
  open(makeFinding({ latest_analysis: makeAnalysis({ analyzed_by: 'openrouter:anthropic/claude-haiku-5.5', cost_usd: 0.0007 }) }));
  expect(screen.getByText(/via claude-haiku-5\.5 · .* · AI cost \$0\.0007/)).toBeInTheDocument();
});

test('a LiteLLM verdict shows its model and cost', async () => {
  mockApi(routes);
  open(makeFinding({ latest_analysis: makeAnalysis({ analyzed_by: 'litellm:vendor/triage-model', cost_usd: 0.0012 }) }));
  expect(screen.getByText(/via triage-model · .* · AI cost \$0\.0012/)).toBeInTheDocument();
});

test('a verdict recorded as claude_code came from Claude Code', async () => {
  mockApi(routes);
  open(makeFinding({ latest_analysis: makeAnalysis({ analyzed_by: 'claude_code' }) }));
  expect(screen.getByText(/via Claude Code/)).toBeInTheDocument();
});

test('a verdict with no recorded model came from Claude Code and shows no cost', async () => {
  mockApi(routes);
  open(makeFinding());
  expect(screen.getByText(/via Claude Code/)).toBeInTheDocument();
  expect(screen.queryByText(/AI cost/)).toBeNull();
});

test('a finding closed by AI is attributed too, one closed by the operator is not', async () => {
  mockApi(routes);
  const analysis = makeAnalysis({ verdict: 'close', analyzed_by: 'openrouter:anthropic/claude-haiku-5.5', cost_usd: 0.0007 });
  const first = renderPage(
    <FindingView finding={makeFinding({ status: 'closed', closed_by: 'ai', latest_analysis: analysis })} entryTitles={titles} onChanged={vi.fn()} />
  );
  expect(screen.getByText(/via claude-haiku-5\.5/)).toBeInTheDocument();
  first.unmount();
  open(makeFinding({ status: 'closed', closed_by: 'human', latest_analysis: analysis }));
  expect(screen.queryByText(/via claude-haiku-5\.5/)).toBeNull();
});

const failedAttempt = (over: Record<string, unknown>) => [
  { ...pending[0], last_attempt_by: 'openrouter:anthropic/claude-haiku-5.5', last_error: 'close needs an operator-backed entry', ...over },
];

test('pending request shows the last rejection', async () => {
  mockApi({ ...routes, '/api/analysis-requests': failedAttempt({ last_error_kind: 'rejected' }) });
  open(triaging());
  expect(await screen.findByText("claude-haiku-5.5's verdict was rejected: close needs an operator-backed entry")).toBeInTheDocument();
});

test('pending request shows a failed attempt that was not a rejection', async () => {
  mockApi({ ...routes, '/api/analysis-requests': failedAttempt({ last_error_kind: 'transient', last_error: 'timed out' }) });
  open(triaging());
  expect(await screen.findByText("claude-haiku-5.5's last attempt failed: timed out")).toBeInTheDocument();
});

test('an earlier failure is not shown once the request is decided', async () => {
  mockApi(routes);
  open(makeFinding({ latest_analysis: makeAnalysis({ last_error: 'timed out', last_error_kind: 'transient' }) }));
  await settle();
  expect(screen.queryByText(/timed out/)).toBeNull();
});
