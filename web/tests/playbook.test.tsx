import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route, Routes } from 'react-router';
import { PlaybookPage } from '@/pages/PlaybookPage';
import type { PlaybookEntry, PlaybookProposal } from '@/types';
import { mockApi } from './fixtures/api';
import { renderPage } from './fixtures/render';

const entry = (over: Partial<PlaybookEntry>): PlaybookEntry => ({
  id: 1,
  title: 'Plex is exposed on 32400',
  body: 'Inbound 32400 to the media host is expected.',
  status: 'active',
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-20T00:00:00Z',
  source_proposal_id: null,
  default_key: null,
  is_default: false,
  ...over,
});

const proposal = (over: Partial<PlaybookProposal>): PlaybookProposal => ({
  id: 10,
  op: 'add',
  entry_id: null,
  title: 'Backups SSH out nightly',
  body: 'The NAS SSHes to the offsite box at 02:00.',
  rationale: 'Three findings closed by hand for this.',
  evidence: { finding_ids: [], history_ids: [] },
  status: 'pending',
  proposed_by: 'ai',
  created_at: '2026-11-27T00:00:00Z',
  decided_at: null,
  decision_note: null,
  evidence_findings: [],
  missing_evidence_count: 0,
  current: null,
  ...over,
});

const ENTRIES = [
  entry({ id: 1 }),
  entry({ id: 2, title: 'Shipped default rule', is_default: true }),
  entry({ id: 9, title: 'Old VPN endpoint', status: 'retired', is_default: true }),
];

function renderPlaybook(path = '/playbook', proposals: PlaybookProposal[] = [], registry = {}) {
  const api = mockApi({ '/api/playbook': { entries: ENTRIES, registry }, '/api/playbook/proposals': proposals });
  renderPage(
    <Routes>
      <Route path="/playbook" element={<PlaybookPage />} />
    </Routes>,
    path
  );
  return api;
}

test('opens on Proposals when some are pending', async () => {
  renderPlaybook('/playbook', [proposal({})]);
  expect(await screen.findByRole('tab', { name: /Proposals/, selected: true })).toBeInTheDocument();
  expect(screen.getByText('Backups SSH out nightly')).toBeInTheDocument();
});

test('opens on Entries when none are pending', async () => {
  renderPlaybook();
  expect(await screen.findByRole('tab', { name: /Entries/, selected: true })).toBeInTheDocument();
});

test('the default badge marks active default entries only', async () => {
  renderPlaybook('/playbook#entry-9');
  const active = (await screen.findByText('Shipped default rule')).closest('[id^=entry-]') as HTMLElement;
  expect(within(active).getByText('Default')).toBeInTheDocument();
  const retired = document.getElementById('entry-9') as HTMLElement;
  expect(within(retired).queryByText('Default')).toBeNull();
});

test('a link to a retired entry opens Entries with the retired list expanded', async () => {
  renderPlaybook('/playbook#entry-9', [proposal({})]);
  expect(await screen.findByRole('tab', { name: /Entries/, selected: true })).toBeInTheDocument();
  await waitFor(() => expect(document.getElementById('entry-9')).toBeVisible());
});

test('accept posts an empty body', async () => {
  const api = renderPlaybook('/playbook', [proposal({})]);
  api.set('POST /api/playbook/proposals/10/accept', { ok: true });
  await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
  await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({}));
  expect(await screen.findByText('Proposal accepted')).toBeInTheDocument();
});

test('edit and accept posts the edited text', async () => {
  const api = renderPlaybook('/playbook', [proposal({})]);
  api.set('POST /api/playbook/proposals/10/accept', { ok: true });
  await userEvent.click(await screen.findByRole('button', { name: 'Edit & accept' }));
  const dialog = await screen.findByRole('dialog');
  const title = within(dialog).getByLabelText('Title');
  await userEvent.clear(title);
  await userEvent.type(title, 'Backups SSH out at 02:00');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Accept edited' }));
  await waitFor(() =>
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({
      edited_title: 'Backups SSH out at 02:00',
      edited_body: 'The NAS SSHes to the offsite box at 02:00.',
    })
  );
});

test('reject posts the optional note', async () => {
  const api = renderPlaybook('/playbook', [proposal({})]);
  api.set('POST /api/playbook/proposals/10/reject', { ok: true });
  await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
  const dialog = await screen.findByRole('alertdialog');
  await userEvent.type(within(dialog).getByPlaceholderText('Why reject it? (optional)'), 'too broad');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
  await waitFor(() => expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({ note: 'too broad' }));
});

test('a proposal for a vanished entry can only be rejected', async () => {
  renderPlaybook('/playbook', [proposal({ op: 'edit', entry_id: 77, current: null })]);
  expect(await screen.findByText(/no longer exists; reject this proposal/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
});

test('add entry posts a proposal from the dialog', async () => {
  const api = renderPlaybook();
  api.set('POST /api/playbook/proposals', { ok: true });
  await userEvent.click(await screen.findByRole('button', { name: 'Add entry' }));
  const dialog = await screen.findByRole('dialog');
  await userEvent.type(within(dialog).getByLabelText('Title'), 'Printer phones home');
  await userEvent.type(within(dialog).getByLabelText('Body'), 'The office printer talks to its vendor cloud.');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Add entry' }));
  await waitFor(() =>
    expect(api.calls.find((c) => c.method === 'POST')?.body).toEqual({
      title: 'Printer phones home',
      body: 'The office printer talks to its vendor cloud.',
    })
  );
});

test('a failed action toasts the server message', async () => {
  const api = renderPlaybook('/playbook', [proposal({})]);
  api.set('POST /api/playbook/proposals/10/accept', () => [409, { error: 'proposal already decided' }]);
  await userEvent.click(await screen.findByRole('button', { name: 'Accept' }));
  expect(await screen.findByText('proposal already decided')).toBeInTheDocument();
});

test('an empty registry names HOMELAB_SERVICES_PATH', async () => {
  renderPlaybook('/playbook?tab=registry');
  expect(await screen.findByText('HOMELAB_SERVICES_PATH')).toBeInTheDocument();
});

test('evidence findings link to the finding drawer', async () => {
  renderPlaybook('/playbook', [
    proposal({ evidence_findings: [{ id: 5, entity_type: 'source_ip', entity_key: '192.0.2.5', status: 'closed' }] }),
  ]);
  expect(await screen.findByRole('link', { name: /192\.0\.2\.5/ })).toHaveAttribute('href', '/findings/5');
});

test('final-I2: after arriving on an entry link, the other tabs still work', async () => {
  renderPlaybook('/playbook#entry-1', [proposal({})]);
  expect(await screen.findByRole('tab', { name: /Entries/, selected: true })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('tab', { name: /Proposals/ }));
  expect(await screen.findByRole('tab', { name: /Proposals/, selected: true })).toBeInTheDocument();
});

test('final-I2: a second entry link while on the page switches to it', async () => {
  mockApi({ '/api/playbook': { entries: ENTRIES, registry: {} }, '/api/playbook/proposals': [proposal({})] });
  renderPage(
    <>
      <Link to="/playbook#entry-9">go to 9</Link>
      <Routes>
        <Route path="/playbook" element={<PlaybookPage />} />
      </Routes>
    </>,
    '/playbook'
  );
  expect(await screen.findByRole('tab', { name: /Proposals/, selected: true })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('link', { name: 'go to 9' }));
  expect(await screen.findByRole('tab', { name: /Entries/, selected: true })).toBeInTheDocument();
  await waitFor(() => expect(document.getElementById('entry-9')).toBeVisible());
});
