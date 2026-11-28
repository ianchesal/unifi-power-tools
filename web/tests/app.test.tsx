import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fetchJson } from '@/api';
import { healthLabel } from '@/lib/health';
import { SHELL_ROUTES, mockApi } from './fixtures/api';
import { renderApp } from './fixtures/render';

test('signed out shows the sign-in form', async () => {
  mockApi({ '/api/auth/session': () => [401, {}] });
  renderApp();
  expect(await screen.findByLabelText('Dashboard password')).toBeInTheDocument();
});

test('the right password opens the shell', async () => {
  const api = mockApi({ ...SHELL_ROUTES, '/api/auth/session': () => [401, {}], 'POST /api/auth/login': { ok: true } });
  renderApp();
  await userEvent.type(await screen.findByLabelText('Dashboard password'), 'pw');
  api.set('/api/auth/session', { ok: true });
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByRole('link', { name: /Overview/ })).toBeInTheDocument();
});

test('a wrong password says so in the form', async () => {
  mockApi({ '/api/auth/session': () => [401, {}], 'POST /api/auth/login': () => [401, {}] });
  renderApp();
  await userEvent.type(await screen.findByLabelText('Dashboard password'), 'nope');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('Wrong password')).toBeInTheDocument();
});

test('a 401 from any later call returns to sign-in', async () => {
  const api = mockApi(SHELL_ROUTES);
  renderApp();
  await screen.findByRole('link', { name: /Overview/ });
  api.set('/api/anything', () => [401, {}]);
  await fetchJson('/api/anything').catch(() => {});
  expect(await screen.findByLabelText('Dashboard password')).toBeInTheDocument();
});

test('sidebar badges show attention and pending proposal counts', async () => {
  mockApi({ ...SHELL_ROUTES, '/api/playbook/proposals': [{ id: 1, status: 'pending' }, { id: 2, status: 'pending' }] });
  renderApp();
  const findings = await screen.findByRole('link', { name: /Findings/ });
  await waitFor(() => expect(findings).toHaveTextContent('2'));
  await waitFor(() => expect(screen.getByRole('link', { name: /Playbook/ })).toHaveTextContent('2'));
});

test('theme toggle switches to light and remembers it', async () => {
  mockApi(SHELL_ROUTES);
  renderApp();
  await screen.findByRole('link', { name: /Overview/ });
  await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
  await userEvent.click(screen.getByRole('button', { name: /light theme/i }));
  await waitFor(() => expect(document.documentElement).not.toHaveClass('dark'));
  expect(localStorage.getItem('upt-theme')).toBe('light');
});

describe('healthLabel', () => {
  test('null while checking', () => expect(healthLabel(null).text).toBe('Checking ingest…'));
  test('ok', () =>
    expect(healthLabel({ status: 'ok', syslog: { bound: true, droppedMessages: 0 }, eventsDb: 'ok' })).toEqual({
      text: 'Syslog listening',
      tone: 'good',
    }));
  test('unbound', () =>
    expect(healthLabel({ status: 'degraded', syslog: { bound: false, droppedMessages: 0 }, eventsDb: 'ok' }).text).toBe(
      'Syslog not listening'
    ));
  test('db error', () =>
    expect(healthLabel({ status: 'degraded', syslog: { bound: true, droppedMessages: 0 }, eventsDb: 'error' }).text).toBe(
      'Events DB error'
    ));
});
