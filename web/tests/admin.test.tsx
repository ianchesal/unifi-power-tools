import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { AdminPage } from '@/pages/AdminPage';
import { mockApi } from './fixtures/api';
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

function renderAdmin(path = '/admin') {
  const api = mockApi({ 'POST /api/admin/backfill-rule-triage': RESULT });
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
