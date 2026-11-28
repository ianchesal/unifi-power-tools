import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router';
import { FindingsPage } from '@/pages/FindingsPage';
import type { Finding } from '@/types';
import { SHELL_ROUTES, mockApi } from './fixtures/api';
import { makeFinding } from './fixtures/finding';
import { renderPage } from './fixtures/render';

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

function renderFindings(path = '/findings') {
  return renderPage(
    <>
      <Routes>
        <Route path="/findings" element={<FindingsPage />} />
        <Route path="/findings/:id" element={<FindingsPage />} />
      </Routes>
      <Where />
    </>,
    path
  );
}

const page = (items: Finding[], total = items.length) => ({ items, total });
const findingsCalls = (api: ReturnType<typeof mockApi>) => api.calls.filter((c) => c.url.pathname === '/api/findings');

test('defaults to the attention tab, first page', async () => {
  const api = mockApi({ ...SHELL_ROUTES, '/api/findings': page([makeFinding()]) });
  renderFindings();
  expect(await screen.findByText('192.0.2.10')).toBeInTheDocument();
  const p = findingsCalls(api)[0].url.searchParams;
  expect([p.get('view'), p.get('limit'), p.get('offset')]).toEqual(['attention', '20', '0']);
});

test('tab counts come from the summary', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': page([]) });
  renderFindings();
  expect(await screen.findByRole('tab', { name: /Needs attention\s*2/ })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /Triaging\s*1/ })).toBeInTheDocument();
});

test('search is debounced into the URL and the request', async () => {
  const api = mockApi({ ...SHELL_ROUTES, '/api/findings': page([]) });
  renderFindings();
  await userEvent.type(await screen.findByRole('searchbox', { name: 'Search findings' }), '10.0');
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('q=10.0'));
  await waitFor(() => expect(findingsCalls(api).at(-1)?.url.searchParams.get('q')).toBe('10.0'));
  expect(findingsCalls(api).some((c) => c.url.searchParams.get('q') === '1')).toBe(false);
});

test('closed tab filters by who closed it', async () => {
  const api = mockApi({ ...SHELL_ROUTES, '/api/findings': page([]) });
  renderFindings('/findings?tab=closed');
  await userEvent.click(await screen.findByRole('combobox', { name: 'Closed by' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Rule' }));
  await waitFor(() => expect(findingsCalls(api).at(-1)?.url.searchParams.get('closed_by')).toBe('rule'));
});

test('a page past the end steps back to the last page', async () => {
  const api = mockApi({ ...SHELL_ROUTES, '/api/findings': page([], 41) });
  renderFindings('/findings?tab=closed&page=3');
  await waitFor(() => expect(findingsCalls(api).at(-1)?.url.searchParams.get('offset')).toBe('40'));
});

test('triaging rows carry a recheck badge; reopened rows say so', async () => {
  mockApi({
    ...SHELL_ROUTES,
    '/api/findings': page([
      makeFinding({ id: 4, status: 'triaging', entity_key: 'recheck-me', latest_analysis: null }),
      makeFinding({ id: 5, status: 'triaging', entity_key: 'came-back', reopen_count: 1, latest_analysis: null }),
    ]),
    '/api/analysis-requests': [{ finding_id: 4, is_recheck: 1 }],
  });
  renderFindings('/findings?tab=triaging');
  const recheckRow = (await screen.findByText('recheck-me')).closest('tr') as HTMLElement;
  // Badges render in the Status column and, for narrow screens, under the entity.
  await waitFor(() => expect(within(recheckRow).getAllByText('Recheck').length).toBeGreaterThan(0));
  const reopenedRow = screen.getByText('came-back').closest('tr') as HTMLElement;
  expect(within(reopenedRow).getAllByText('Back after you closed it').length).toBeGreaterThan(0);
});

test('clicking a row opens that finding, keeping the filters', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': page([makeFinding({ id: 9 })]) });
  renderFindings('/findings?tab=attention&q=192');
  await userEvent.click(await screen.findByText('192.0.2.10'));
  expect(screen.getByTestId('where')).toHaveTextContent('/findings/9?tab=attention&q=192');
});

test('each tab has its own empty state', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': page([]) });
  renderFindings('/findings?tab=triaging');
  expect(await screen.findByText('Nothing waiting on triage.')).toBeInTheDocument();
});

test('a /findings/:id URL opens the drawer; closing it keeps the filters', async () => {
  mockApi({
    ...SHELL_ROUTES,
    '/api/findings': page([makeFinding({ id: 9 })]),
    '/api/findings/9/history': [],
  });
  renderFindings('/findings/9?tab=attention&q=192');
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Finding #9 · attention')).toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/findings\?tab=attention&q=192$/));
});

test('final-I1: after an action on a looked-up finding, the drawer shows its new state', async () => {
  let status: 'closed' | 'triaging' = 'closed';
  const f42 = () => makeFinding({ id: 42, entity_key: 'looked-up', status, closed_by: status === 'closed' ? 'ai' : null });
  mockApi({
    ...SHELL_ROUTES,
    '/api/findings': (_b: unknown, url: URL) =>
      url.searchParams.has('limit') ? page([]) : url.searchParams.get('view') === status ? [f42()] : [],
    '/api/findings/42/history': [],
    'POST /api/findings/42/reanalyze': () => {
      status = 'triaging';
      return { ok: true };
    },
  });
  renderFindings('/findings/42');
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Finding #42 · closed')).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Re-analyze' }));
  expect(await within(dialog).findByText('Finding #42 · triaging')).toBeInTheDocument();
  expect(within(dialog).queryByRole('button', { name: 'Re-analyze' })).toBeNull();
});

test('final-M5: a triaging row does not show its old risk as current', async () => {
  mockApi({
    ...SHELL_ROUTES,
    '/api/findings': page([makeFinding({ id: 3, status: 'triaging', entity_key: 'requeued' })]),
    '/api/analysis-requests': [],
  });
  renderFindings('/findings?tab=triaging');
  const row = (await screen.findByText('requeued')).closest('tr') as HTMLElement;
  expect(within(row).queryByText(/risk/i)).toBeNull();
});
