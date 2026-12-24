import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AnalyzeQueueButton } from '@/findings/AnalyzeQueueButton';
import { aiOn, makeQueue, makeRun, makeUndecided, running } from './fixtures/ai';
import { mockApi } from './fixtures/api';
import { renderPage } from './fixtures/render';

const AFTER_POLL = { timeout: 3500 };
const button = (name = 'Analyze queue') => screen.findByRole('button', { name });
// Sonner marks each toast with its kind.
const toastType = (el: HTMLElement) => el.closest('[data-sonner-toast]')?.getAttribute('data-type');

test('Analyze queue starts a run, shows progress, then sums it up', async () => {
  let info = aiOn();
  const api = mockApi({ '/api/ai/run': () => info, 'POST /api/ai/run': () => [202, running()] });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 3 })} />);
  await userEvent.click(await button());
  expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({});
  expect(await button('Analyzing 1/3…')).toBeDisabled();
  info = aiOn(running({ state: 'idle', done: 3, closed: 1, attention: 1, rejected: 1, cost_usd: 0.0012 }));
  const summary = await screen.findByText('Analyzed 3: 1 closed, 1 need you, 1 rejected · $0.0012', {}, AFTER_POLL);
  expect(toastType(summary)).toBe('success');
  expect(await button()).toBeEnabled();
  // Mount, the poll that saw it finish, then the app-wide refresh.
  await waitFor(() => expect(api.calls.filter((c) => c.method === 'GET')).toHaveLength(3));
});

test('a run already going on load is followed, and its first error is shown', async () => {
  let info = aiOn(running({ done: 1 }));
  mockApi({ '/api/ai/run': () => info });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 3 })} />);
  expect(await button('Analyzing 2/3…')).toBeDisabled();
  info = aiOn(running({ state: 'idle', done: 2, closed: 1, failed: 1, first_error: 'out of credits' }));
  expect(toastType(await screen.findByText('out of credits', {}, AFTER_POLL))).toBe('error');
  const summary = screen.getByText('Analyzed 2: 1 closed, 0 need you, 0 rejected, 1 failed · $0.0000');
  expect(toastType(summary)).toBe('warning');
});

test('failed requests make the summary a warning, even with no first error', async () => {
  let info = aiOn(running());
  mockApi({ '/api/ai/run': () => info });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 3 })} />);
  await button('Analyzing 1/3…');
  info = aiOn(running({ state: 'idle', done: 3, closed: 2, failed: 1, cost_usd: 0.001 }));
  const summary = await screen.findByText('Analyzed 3: 2 closed, 0 need you, 0 rejected, 1 failed · $0.0010', {}, AFTER_POLL);
  expect(toastType(summary)).toBe('warning');
});

test('double start shows an info toast', async () => {
  mockApi({ '/api/ai/run': aiOn(), 'POST /api/ai/run': () => [409, { error: 'a run is already in progress' }] });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 1 })} />);
  await userEvent.click(await button());
  expect(await screen.findByText('A run is already in progress')).toBeInTheDocument();
});

test('any other failure to start is an error toast', async () => {
  mockApi({ '/api/ai/run': aiOn(), 'POST /api/ai/run': () => [500, { error: 'boom' }] });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 1 })} />);
  await userEvent.click(await button());
  expect(await screen.findByText('boom')).toBeInTheDocument();
});

test('an empty queue disables the button, and an idle service is not polled', async () => {
  const api = mockApi({ '/api/ai/run': aiOn(makeRun()) });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 0 })} />);
  expect(await button()).toBeDisabled();
  await new Promise((r) => setTimeout(r, 2200));
  await waitFor(() => expect(api.calls).toHaveLength(1));
});

test('a queue of only undecided requests disables the button', async () => {
  mockApi({ '/api/ai/run': aiOn() });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 2, undecided: [makeUndecided(1), makeUndecided(2)] })} />);
  expect(await button()).toBeDisabled();
});

test('one request the run can still take keeps the button enabled', async () => {
  mockApi({ '/api/ai/run': aiOn() });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 2, undecided: [makeUndecided(1)] })} />);
  expect(await button()).toBeEnabled();
});

test('the summary counts the requests skipped as undecided', async () => {
  let info = aiOn(running());
  mockApi({ '/api/ai/run': () => info });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 3 })} />);
  await button('Analyzing 1/3…');
  info = aiOn(running({ state: 'idle', done: 1, closed: 1, ineligible: 2, cost_usd: 0.001 }));
  expect(
    await screen.findByText('Analyzed 1: 1 closed, 0 need you, 0 rejected · $0.0010 · 2 skipped as undecided', {}, AFTER_POLL)
  ).toBeInTheDocument();
});

test('a finished feedback review sums up its proposals, a warning on a skip', async () => {
  let info = aiOn(running({ kind: 'feedback', total: 1 }));
  mockApi({ '/api/ai/run': () => info });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 0 })} />);
  await button('Reviewing feedback…');
  info = aiOn(
    running({
      kind: 'feedback',
      state: 'idle',
      total: 1,
      done: 1,
      cost_usd: 0.0021,
      feedback: { rows_sent: 3, proposals_created: 1, proposals_skipped: 1 },
    })
  );
  const summary = await screen.findByText('Reviewed 3 decisions: 1 proposal, 1 skipped · $0.0021', {}, AFTER_POLL);
  expect(toastType(summary)).toBe('warning');
});

test('a feedback review that found nothing left says so, not "Reviewed 0"', async () => {
  let info = aiOn(running({ kind: 'feedback', total: 1 }));
  mockApi({ '/api/ai/run': () => info });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 0 })} />);
  await button('Reviewing feedback…');
  info = aiOn(
    running({
      kind: 'feedback',
      state: 'idle',
      total: 1,
      done: 1,
      skipped: 1,
      feedback: { rows_sent: 0, proposals_created: 0, proposals_skipped: 0 },
    })
  );
  expect(await screen.findByText('Nothing left to review', {}, AFTER_POLL)).toBeInTheDocument();
  expect(screen.queryByText(/Reviewed 0/)).toBeNull();
});

test('a failed feedback review is a warning that says so, not "Reviewed N"', async () => {
  let info = aiOn(running({ kind: 'feedback', total: 1 }));
  mockApi({ '/api/ai/run': () => info });
  renderPage(<AnalyzeQueueButton queue={makeQueue({ count: 0 })} />);
  await button('Reviewing feedback…');
  info = aiOn(
    running({
      kind: 'feedback',
      state: 'idle',
      total: 1,
      done: 1,
      failed: 1,
      cost_usd: 0.0005,
      first_error: 'the provider timed out',
      feedback: { rows_sent: 20, proposals_created: 0, proposals_skipped: 0 },
    })
  );
  const summary = await screen.findByText('The feedback review failed · $0.0005', {}, AFTER_POLL);
  expect(toastType(summary)).toBe('warning');
  expect(toastType(screen.getByText('the provider timed out'))).toBe('error');
  expect(screen.queryByText(/Reviewed 20/)).toBeNull();
});
