import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TodayPage } from '@/pages/TodayPage';
import { aiOn, makeQueue, makeUndecided, settle } from './fixtures/ai';
import { SHELL_ROUTES, mockApi } from './fixtures/api';
import { makeFinding } from './fixtures/finding';
import { renderPage } from './fixtures/render';

vi.mock('@/clipboard', () => ({ copyText: vi.fn(async () => true) }));

const two = [makeFinding({ id: 1, entity_key: '192.0.2.1' }), makeFinding({ id: 2, entity_key: '192.0.2.2' })];
const now = () => new Date().toISOString();
const summary = (last_event_at: string | null) => ({
  attention: 0,
  triaging: 0,
  closed_last_7d: { rule: 21, ai: 3, human: 1, system: 0 },
  last_event_at,
});

test('opens on the first finding that needs the operator', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': two });
  renderPage(<TodayPage />);
  const article = await screen.findByRole('article', { name: '192.0.2.1' });
  expect(within(article).getByRole('button', { name: 'Handled' })).toBeInTheDocument();
  expect(screen.getByText('2 findings need you')).toBeInTheDocument();
});

test('picking another finding opens it in place', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': two });
  renderPage(<TodayPage />);
  await userEvent.click(await screen.findByRole('button', { name: /192\.0\.2\.2/ }));
  expect(await screen.findByRole('article', { name: '192.0.2.2' })).toBeInTheDocument();
  expect(screen.queryByRole('article', { name: '192.0.2.1' })).toBeNull();
});

test('handling one finding moves on to the next', async () => {
  let left = two;
  mockApi({
    ...SHELL_ROUTES,
    '/api/findings': () => left,
    'POST /api/findings/1/close': () => {
      left = two.slice(1);
      return { ok: true };
    },
  });
  renderPage(<TodayPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Handled' }));
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(await screen.findByRole('article', { name: '192.0.2.2' })).toBeInTheDocument();
});

test('nothing to do shows the evidence that the service is working', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': [], '/api/findings-summary': summary(now()) });
  renderPage(<TodayPage />);
  expect(await screen.findByRole('heading', { name: 'Nothing needs you' })).toBeInTheDocument();
  expect(await screen.findByText('Events are arriving')).toBeInTheDocument();
  expect(screen.getByText('21 by rules, 3 by AI, 1 by you.')).toBeInTheDocument();
  expect(screen.getByText('Events are arriving and every finding has been decided.')).toBeInTheDocument();
});

test('an empty list is not called good news when ingest is down, quiet or unused', async () => {
  const down = { status: 'degraded', syslog: { bound: false, droppedMessages: 0 }, eventsDb: 'ok' };
  const api = mockApi({ ...SHELL_ROUTES, '/api/findings': [], '/api/findings-summary': summary(now()), '/health': down });
  const first = renderPage(<TodayPage />);
  expect(await screen.findByText('New events are not being recorded')).toBeInTheDocument();
  expect(await screen.findByText(/don't rely on this yet/)).toBeInTheDocument();
  first.unmount();
  api.set('/health', SHELL_ROUTES['/health']);
  api.set('/api/findings-summary', summary('2026-01-01T00:00:00Z'));
  const second = renderPage(<TodayPage />);
  expect(await screen.findByText('No events in the last 24 hours')).toBeInTheDocument();
  second.unmount();
  api.set('/api/findings-summary', summary(null));
  renderPage(<TodayPage />);
  expect(await screen.findByText('No events received yet')).toBeInTheDocument();
});

test('findings waiting for AI offer the triage command', async () => {
  const { copyText } = await import('@/clipboard');
  mockApi({
    ...SHELL_ROUTES,
    '/api/findings': [],
    '/api/findings-summary': summary(now()),
    '/api/queue': makeQueue({ count: 2, oldest_created_at: now() }),
  });
  renderPage(<TodayPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Copy command' }));
  expect(copyText).toHaveBeenCalledWith('/mcp__unifi-power-tools__triage');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument());
});

test('a failed load says so rather than claiming all is well', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': () => [500, { error: 'db locked' }] });
  renderPage(<TodayPage />);
  expect(await screen.findByText(/Couldn't load findings:/)).toBeInTheDocument();
  expect(screen.queryByText('Nothing needs you')).toBeNull();
});

const waiting = makeQueue({ count: 2, oldest_created_at: now() });

test('no AI controls when disabled', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': [], '/api/findings-summary': summary(now()), '/api/queue': waiting });
  renderPage(<TodayPage />);
  expect(await screen.findByRole('button', { name: 'Copy command' })).toBeInTheDocument();
  expect(screen.getByText('/mcp__unifi-power-tools__triage')).toBeInTheDocument();
  await settle();
  expect(screen.queryByRole('button', { name: 'Analyze queue' })).toBeNull();
});

test('AI on drops the Claude Code command from the all-clear card', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': [], '/api/findings-summary': summary(now()), '/api/queue': waiting, '/api/ai/run': aiOn() });
  renderPage(<TodayPage />);
  await screen.findByRole('button', { name: 'Analyze queue' });
  expect(screen.queryByRole('button', { name: 'Copy command' })).toBeNull();
  expect(screen.queryByText('/mcp__unifi-power-tools__triage')).toBeNull();
  expect(screen.queryByText(/in Claude Code\./)).toBeNull();
});

test('AI on drops Copy command beside the waiting count', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': two, '/api/queue': waiting, '/api/ai/run': aiOn() });
  renderPage(<TodayPage />);
  await screen.findByRole('button', { name: 'Analyze queue' });
  expect(screen.queryByRole('button', { name: 'Copy command' })).toBeNull();
});

test('AI on offers Analyze queue on the all-clear card', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': [], '/api/findings-summary': summary(now()), '/api/queue': waiting, '/api/ai/run': aiOn() });
  renderPage(<TodayPage />);
  expect(await screen.findByRole('button', { name: 'Analyze queue' })).toBeEnabled();
});

test('AI on offers Analyze queue beside the waiting count', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': two, '/api/queue': waiting, '/api/ai/run': aiOn() });
  renderPage(<TodayPage />);
  expect(await screen.findByRole('button', { name: 'Analyze queue' })).toBeEnabled();
  expect(screen.getByRole('link', { name: /2 more findings are waiting for AI/ })).toBeInTheDocument();
});

test('undecided list on Today', async () => {
  const queue = makeQueue({ count: 1, oldest_created_at: now(), undecided: [makeUndecided(9)] });
  mockApi({ ...SHELL_ROUTES, '/api/findings': [], '/api/findings-summary': summary(now()), '/api/queue': queue });
  renderPage(<TodayPage />);
  expect(await screen.findByText("1 request the AI couldn't decide: open it or run Claude Code")).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '192.0.2.50' })).toHaveAttribute('href', '/findings/9');
});

test('several undecided requests are listed beside an open finding', async () => {
  const queue = makeQueue({ count: 2, undecided: [makeUndecided(9), makeUndecided(10, '192.0.2.51')] });
  mockApi({ ...SHELL_ROUTES, '/api/findings': two, '/api/queue': queue });
  renderPage(<TodayPage />);
  expect(await screen.findByText("2 requests the AI couldn't decide: open them or run Claude Code")).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '192.0.2.51' })).toHaveAttribute('href', '/findings/10');
});

test('no undecided requests, no list', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/findings': [], '/api/findings-summary': summary(now()), '/api/queue': waiting });
  renderPage(<TodayPage />);
  await screen.findByRole('button', { name: 'Copy command' });
  expect(screen.queryByText(/couldn't decide/)).toBeNull();
});
