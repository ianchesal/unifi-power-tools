import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { FindingDrawer } from '@/findings/FindingDrawer';
import type { Finding } from '@/types';
import { mockApi } from './fixtures/api';
import { makeAnalysis, makeFinding } from './fixtures/finding';
import { renderPage } from './fixtures/render';

const titles = new Map([[3, 'Plex on tranquility']]);

function open(f: Finding, rows: Finding[] = [f], onChanged = vi.fn(), onClose = vi.fn()) {
  renderPage(<FindingDrawer id={f.id} rows={rows} entryTitles={titles} onClose={onClose} onChanged={onChanged} />);
  return { onChanged, onClose };
}

const routes = { '/api/findings/1/history': [], '/api/findings/1/activity': [] };

test('a current recommendation shows risk, headline, action, relied-on and reasoning', async () => {
  mockApi(routes);
  open(makeFinding({ latest_analysis: makeAnalysis({ cited_entries: '[3,8]' }) }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Medium risk')).toBeInTheDocument();
  expect(within(dialog).getByRole('heading', { name: 'Outbound scan from a LAN host' })).toBeInTheDocument();
  expect(within(dialog).getByText('Recommended action')).toBeInTheDocument();
  expect(within(dialog).getByRole('link', { name: 'Plex on tranquility' })).toHaveAttribute('href', '/playbook#entry-3');
  expect(within(dialog).getByRole('link', { name: 'entry #8' })).toHaveAttribute('href', '/playbook#entry-8');
  expect(within(dialog).getByRole('button', { name: /Full reasoning/ })).toBeInTheDocument();
  expect(within(dialog).queryByRole('button', { name: 'Re-analyze' })).toBeNull();
});

test('a human decision after the analysis shows the fallback and Re-analyze', async () => {
  mockApi(routes);
  open(makeFinding({ last_triaged_at: '2026-11-27T12:00:00Z', latest_reopen_note: 'still scanning' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('heading', { name: 'Reopened — no AI recommendation yet' })).toBeInTheDocument();
  expect(within(dialog).getByText('“still scanning”')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Re-analyze' })).toBeInTheDocument();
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
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByRole('button', { name: /Handled|Not a concern|This was wrong|Re-analyze/ })).toBeNull();
});

test('a failed action toasts the server message and reloads the list', async () => {
  mockApi({ ...routes, 'POST /api/findings/1/close': () => [409, { error: 'already closed' }] });
  const { onChanged } = open(makeFinding());
  await userEvent.click(await screen.findByRole('button', { name: 'Handled' }));
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect(await screen.findByText('Finding #1: already closed')).toBeInTheDocument();
  expect(onChanged).toHaveBeenCalled();
});

test('a finding not in the rows is looked up; a missing one says so', async () => {
  mockApi({ '/api/findings': [] });
  renderPage(<FindingDrawer id={42} rows={[]} entryTitles={titles} onClose={vi.fn()} onChanged={vi.fn()} />);
  expect(await screen.findByText('Finding not found')).toBeInTheDocument();
});

test('raw events and history load in their tabs', async () => {
  mockApi({
    '/api/findings/1/history': [{ id: 1, finding_id: 1, at: '2026-11-27T09:00:00Z', kind: 'created', actor: 'system', summary: 'Created', note: null }],
    '/api/findings/1/activity': [
      { id: 5, received_at: '2026-11-27T09:00:00Z', category: 'ips', severity: 3, source_ip: '192.0.2.10', dest_ip: '198.51.100.1', action: 'blocked', signature: 'ET SCAN', message: null, raw: 'CEF:0|x UNIFIreference=https://example.test/r' },
    ],
  });
  open(makeFinding());
  expect(await screen.findByText('Created')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('tab', { name: 'Raw events' }));
  expect(await screen.findByText('192.0.2.10 → 198.51.100.1')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Reference/ })).toHaveAttribute('href', 'https://example.test/r');
});

test('final-I3: a triaging finding with a pending recheck says so in the drawer', async () => {
  mockApi({ ...routes, '/api/analysis-requests': [{ finding_id: 1, is_recheck: 1 }] });
  open(makeFinding({ status: 'triaging', latest_analysis: null }));
  expect(await within(await screen.findByRole('dialog')).findByText('Recheck')).toBeInTheDocument();
});

test('final-M1: switching to a finding that must be looked up never shows the previous one', async () => {
  mockApi({ ...routes, '/api/findings': () => new Promise(() => {}) });
  const first = makeFinding({ id: 12, entity_key: 'first-finding' });
  function Harness() {
    const [id, setId] = useState(12);
    return (
      <>
        <button type="button" onClick={() => setId(87)}>
          switch
        </button>
        <FindingDrawer id={id} rows={[first]} entryTitles={titles} onClose={vi.fn()} onChanged={vi.fn()} />
      </>
    );
  }
  renderPage(<Harness />);
  await screen.findAllByText('first-finding');
  // The sheet is modal; click the trigger outside it directly.
  (screen.getByText('switch', { selector: 'button' }) as HTMLButtonElement).click();
  await waitFor(() => expect(screen.queryAllByText('first-finding')).toHaveLength(0));
  expect(screen.queryByRole('button', { name: 'Handled' })).toBeNull();
});
