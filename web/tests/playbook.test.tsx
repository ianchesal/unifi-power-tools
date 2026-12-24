import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route, Routes } from 'react-router';
import { PlaybookPage } from '@/pages/PlaybookPage';
import type { FeedbackReview, PlaybookEntry, PlaybookProposal } from '@/types';
import { aiOn } from './fixtures/ai';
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
  proposed_via: null,
  ...over,
});

const ENTRIES = [
  entry({ id: 1 }),
  entry({ id: 2, title: 'Shipped default rule', is_default: true }),
  entry({ id: 9, title: 'Old VPN endpoint', status: 'retired', is_default: true }),
];

function renderPlaybook(
  path = '/playbook',
  proposals: PlaybookProposal[] = [],
  registry = {},
  extra: { unreviewed_feedback?: number; last_feedback_review?: FeedbackReview | null; ai?: boolean } = {}
) {
  const { unreviewed_feedback = 0, last_feedback_review = null, ai = false } = extra;
  const api = mockApi({
    '/api/playbook': { entries: ENTRIES, registry, unreviewed_feedback, last_feedback_review },
    '/api/playbook/proposals': proposals,
    '/api/ai/run': ai ? aiOn() : { ai_enabled: false, model: null, run: null, total_cost_usd: 0 },
  });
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

test('evidence findings link to the finding page', async () => {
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
  mockApi({
    '/api/playbook': { entries: ENTRIES, registry: {}, unreviewed_feedback: 0, last_feedback_review: null },
    '/api/playbook/proposals': [proposal({})],
  });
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

const review = (over: Partial<FeedbackReview> = {}): FeedbackReview => ({
  id: 1,
  started_at: '2026-12-23T09:59:00Z',
  finished_at: '2026-12-23T10:00:00Z',
  model: 'openrouter:anthropic/claude-haiku-5.5',
  rows_sent: 3,
  proposals_created: 1,
  proposals_skipped: 1,
  tokens_in: 1000,
  tokens_cached: 0,
  tokens_out: 200,
  cost_usd: 0.0021,
  summary: 'You keep closing the NAS backup SSH by hand.',
  registry_candidates: [{ host: '192.0.2.10', port: 22, service: 'ssh', why: 'nightly offsite backup' }],
  skipped: [
    {
      op: 'edit',
      entry_id: 99,
      title: 'Retired VPN note',
      body: 'The old VPN endpoint is gone.',
      rationale: 'The operator says the VPN was moved.',
      reason: 'entry 99 is not active',
    },
  ],
  error: null,
  error_kind: null,
  ...over,
});

test('feedback: with AI on, Review feedback posts an empty body', async () => {
  const api = renderPlaybook('/playbook?tab=proposals', [], {}, { unreviewed_feedback: 2, ai: true });
  expect(await screen.findByText(/2 of your decisions haven't been reviewed/)).toBeInTheDocument();
  api.set('POST /api/ai/feedback-review', () => [202, { ...aiOn().run, state: 'running', kind: 'feedback', total: 1 }]);
  const button = await screen.findByRole('button', { name: 'Review feedback' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  await waitFor(() =>
    expect(api.calls.find((c) => c.method === 'POST' && c.url.pathname === '/api/ai/feedback-review')?.body).toEqual({})
  );
});

test('feedback: with AI off, the line points at Claude Code and has no button', async () => {
  renderPlaybook('/playbook?tab=proposals', [], {}, { unreviewed_feedback: 1 });
  expect(
    await screen.findByText("1 of your decisions hasn't been reviewed — run the Claude Code triage to review them.")
  ).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Review feedback' })).toBeNull();
});

test('feedback: more than one unreviewed decision uses the plural', async () => {
  renderPlaybook('/playbook?tab=proposals', [], {}, { unreviewed_feedback: 3 });
  expect(
    await screen.findByText("3 of your decisions haven't been reviewed — run the Claude Code triage to review them.")
  ).toBeInTheDocument();
});

test('feedback: no header line when nothing is unreviewed', async () => {
  renderPlaybook('/playbook?tab=proposals', [proposal({})], {}, { unreviewed_feedback: 0, ai: true });
  await screen.findByText('Backups SSH out nightly');
  expect(screen.queryByText(/haven't been reviewed/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Review feedback' })).toBeNull();
});

test('feedback: a 422 is an info toast, not the busy message', async () => {
  const api = renderPlaybook('/playbook?tab=proposals', [], {}, { unreviewed_feedback: 2, ai: true });
  api.set('POST /api/ai/feedback-review', () => [422, { error: 'no feedback to review' }]);
  const button = await screen.findByRole('button', { name: 'Review feedback' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  const toast = await screen.findByText('Nothing to review — refreshing');
  expect(toast.closest('[data-sonner-toast]')?.getAttribute('data-type')).toBe('info');
  expect(screen.queryByText('A run is already in progress')).toBeNull();
});

test('feedback: the last review card shows candidates and skipped proposals', async () => {
  renderPlaybook('/playbook?tab=proposals', [], {}, { last_feedback_review: review() });
  expect(await screen.findByText('Last feedback review')).toBeInTheDocument();
  expect(screen.getByText(/claude-haiku-5\.5/)).toBeInTheDocument();
  expect(screen.getByText('You keep closing the NAS backup SSH by hand.')).toBeInTheDocument();
  expect(screen.getByText((_, el) => el?.tagName === 'LI' && el.textContent === '192.0.2.10:22 — ssh: nightly offsite backup')).toBeInTheDocument();
  expect(screen.getByText(/entry 99 is not active/)).toBeInTheDocument();
  expect(screen.getByText('Retired VPN note')).toBeInTheDocument();
  expect(screen.getByText('The old VPN endpoint is gone.')).toBeInTheDocument();
  expect(screen.getByText('Why: The operator says the VPN was moved.')).toBeInTheDocument();
});

test('feedback: a failed review says nothing was marked reviewed', async () => {
  renderPlaybook('/playbook?tab=proposals', [], {}, {
    last_feedback_review: review({
      rows_sent: 20,
      proposals_created: 0,
      proposals_skipped: 0,
      summary: null,
      registry_candidates: [],
      skipped: [],
      error: 'the provider timed out',
      error_kind: 'transient',
    }),
  });
  expect(await screen.findByText(/sent 20 decisions, none marked reviewed/)).toBeInTheDocument();
  expect(screen.queryByText(/reviewed 20 decisions/)).toBeNull();
  expect(screen.getByText('the provider timed out')).toBeInTheDocument();
});

test('feedback: no last review card before any review', async () => {
  renderPlaybook('/playbook?tab=proposals', [proposal({})]);
  await screen.findByText('Backups SSH out nightly');
  expect(screen.queryByText('Last feedback review')).toBeNull();
});

test('a proposal filed by a review names the model', async () => {
  renderPlaybook('/playbook', [proposal({ proposed_via: 'openrouter:anthropic/claude-haiku-5.5' })]);
  expect(await screen.findByText('proposed by AI (claude-haiku-5.5)')).toBeInTheDocument();
});
