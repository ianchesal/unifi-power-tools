import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import App from '@/App';
import { Providers } from '@/providers';

export function renderWithProviders(ui: ReactNode, path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Providers>{ui}</Providers>
    </MemoryRouter>
  );
}

export function renderApp(path = '/') {
  return renderWithProviders(<App />, path);
}
