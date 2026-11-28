import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router';
import App from '@/App';
import { SHELL_ROUTES, mockApi } from './fixtures/api';
import { makeFinding } from './fixtures/finding';
import { renderWithProviders } from './fixtures/render';

vi.mock('@/clipboard', () => ({ copyText: vi.fn(async () => true) }));

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search + loc.hash}</div>;
}

const ROUTES = {
  ...SHELL_ROUTES,
  '/api/playbook': {
    entries: [
      { id: 3, title: 'Plex is exposed on 32400', body: '', status: 'active', is_default: false },
      { id: 4, title: 'Backups SSH out nightly', body: '', status: 'active', is_default: false },
    ],
    registry: {},
  },
  '/api/findings': [],
  '/api/stats/activity-over-time': [],
  '/api/stats/top-signatures': [],
  '/api/stats/top-source-ips': [],
  '/api/stats/severity-distribution': [],
};

async function openPalette() {
  renderWithProviders(
    <>
      <App />
      <Where />
    </>
  );
  await screen.findByRole('link', { name: /Overview/ });
  await userEvent.keyboard('{Control>}k{/Control}');
  return screen.findByRole('dialog');
}

test('Ctrl+K opens the palette and navigates', async () => {
  mockApi(ROUTES);
  const dialog = await openPalette();
  await userEvent.click(within(dialog).getByRole('option', { name: /^Findings$/ }));
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/findings$/);
});

test('the backfill action only opens the admin confirmation', async () => {
  const api = mockApi(ROUTES);
  const dialog = await openPalette();
  await userEvent.click(within(dialog).getByRole('option', { name: /Run rule-triage backfill/ }));
  expect(screen.getByTestId('where')).toHaveTextContent('/admin?confirm=backfill');
  expect(api.calls.some((c) => c.method === 'POST')).toBe(false);
});

test('typing searches findings across views, capped at 8', async () => {
  const many = (view: string) => Array.from({ length: 5 }, (_, i) => makeFinding({ id: view.length * 10 + i, entity_key: `10.0.${view}.${i}` }));
  const api = mockApi({
    ...ROUTES,
    // Unpaged calls (the overview) get an array, as the real API does.
    '/api/findings': (_b: unknown, url: URL) =>
      url.searchParams.has('limit') ? { items: many(url.searchParams.get('view') ?? ''), total: 5 } : [],
  });
  const dialog = await openPalette();
  await userEvent.type(within(dialog).getByRole('combobox'), '10.0');
  await waitFor(() => expect(within(dialog).getAllByRole('option', { name: /10\.0\./ })).toHaveLength(8));
  const searches = api.calls.filter((c) => c.url.pathname === '/api/findings' && c.url.searchParams.get('q') === '10.0');
  expect(searches[0].url.searchParams.get('view')).toBe('attention');
  expect(searches[0].url.searchParams.get('limit')).toBe('8');
  await userEvent.click(within(dialog).getAllByRole('option', { name: /10\.0\./ })[0]);
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/findings\/\d+$/);
});

test('a failed search says so instead of crashing', async () => {
  mockApi({ ...ROUTES, '/api/findings': () => [500, { error: 'nope' }] });
  const dialog = await openPalette();
  await userEvent.type(within(dialog).getByRole('combobox'), 'abc');
  expect(await within(dialog).findByText('Search failed')).toBeInTheDocument();
});

test('playbook entries filter by title and link to the entry', async () => {
  mockApi(ROUTES);
  const dialog = await openPalette();
  await userEvent.type(within(dialog).getByRole('combobox'), 'plex');
  await userEvent.click(await within(dialog).findByRole('option', { name: /Plex is exposed on 32400/ }));
  expect(screen.getByTestId('where')).toHaveTextContent('/playbook#entry-3');
});

test('copy triage command toasts', async () => {
  mockApi(ROUTES);
  const dialog = await openPalette();
  await userEvent.click(within(dialog).getByRole('option', { name: /Copy triage command/ }));
  expect(await screen.findByText('Triage command copied')).toBeInTheDocument();
});
