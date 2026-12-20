import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ResultsPanel } from '@/findings/ResultsPanel';
import { PageHeader } from '@/shell/PageHeader';
import type { Evidence } from '@/types';
import { mockApi } from './fixtures/api';
import { renderPage } from './fixtures/render';

const evidence = (over: Partial<Evidence> = {}): Evidence => ({
  at: 'verdict',
  window: { since: '2026-11-27T07:00:00Z', until: '2026-11-28T07:00:00Z' },
  history_days: 14,
  measurements: [
    { key: 'events', subject: null, value: 412, usual: { min: 3, max: 9 }, flag: 'high' },
    { key: 'unblocked', subject: null, value: 0, usual: { min: 0, max: 0 }, flag: 'usual' },
    { key: 'top_counterpart', subject: 'nas-backup', value: 371, usual: { min: 0, max: 4 }, flag: 'high' },
  ],
  top: { counterparts: [{ value: '10.0.20.15', count: 371, name: 'nas-backup' }], destinations: [], ports: [{ value: 22, count: 412 }] },
  since_verdict: { since: '2026-11-28T08:00:00Z', total: 0, unblocked: 0, top_counterparts: [] },
  recheck: null,
  known_client: null,
  ...over,
});

const show = (e: unknown, type: 'signature' | 'source_ip' = 'signature') => {
  mockApi({ '/api/findings/1/evidence': e });
  renderPage(<ResultsPanel findingId={1} entityType={type} />);
};

test('each result shows its value, usual range and flag', async () => {
  show(evidence());
  const row = (await screen.findByText('Events')).closest('tr') as HTMLElement;
  expect(within(row).getByText('412')).toBeInTheDocument();
  expect(within(row).getByText('3–9')).toBeInTheDocument();
  expect(within(row).getByText('High')).toBeInTheDocument();
  expect(screen.getByText('From nas-backup')).toBeInTheDocument();
  expect(screen.getByText('Results at the verdict')).toBeInTheDocument();
  expect(screen.getByText('Since the verdict: no new events')).toBeInTheDocument();
});

test('with too little history it says so and shows no range', async () => {
  show(
    evidence({ history_days: 1, measurements: [{ key: 'events', subject: null, value: 4, usual: null, flag: null }] })
  );
  expect(await screen.findByText(/No usual range yet: that needs 7 days of history and there is 1/)).toBeInTheDocument();
  expect(screen.queryByRole('columnheader', { name: 'Usual' })).toBeNull();
});

test('new activity is stated without judging the verdict', async () => {
  show(
    evidence({
      since_verdict: { since: '2026-11-28T08:00:00Z', total: 6, unblocked: 1, top_counterparts: [{ value: '10.0.20.15', count: 6, name: 'nas-backup' }] },
    })
  );
  expect(await screen.findByText('Since the verdict: 6 new events')).toBeInTheDocument();
  expect(screen.getByText('1 IPS alert not blocked, mostly nas-backup')).toBeInTheDocument();
});

test('a recheck shows both periods', async () => {
  show(evidence({ recheck: { before: { total: 12, by_action: { blocked: 12 } }, after: { total: 1, by_action: { allowed: 1 } } } }));
  expect(await screen.findByText('12 events, 12 blocked')).toBeInTheDocument();
  expect(screen.getByText('1 event, 1 allowed')).toBeInTheDocument();
});

test('says when the events are gone, and when loading fails', async () => {
  show(evidence({ window: null, measurements: [] }));
  expect(await screen.findByText(/No events are left to measure/)).toBeInTheDocument();
  show(() => [500, { error: 'nope' }]);
  expect(await screen.findByText(/Couldn't load the results:/)).toBeInTheDocument();
});

test('Refresh reads the results again after a failure', async () => {
  const api = mockApi({ '/api/findings/1/evidence': () => [500, {}] });
  renderPage(
    <>
      <PageHeader title="Finding" />
      <ResultsPanel findingId={1} entityType="signature" />
    </>
  );
  await screen.findByText(/Couldn't load the results/);
  api.set('/api/findings/1/evidence', evidence());
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('Results at the verdict')).toBeInTheDocument();
});
