import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import App from '@/App';
import { SidebarProvider } from '@/components/ui/sidebar';
import { AiRunProvider } from '@/lib/aiRun';
import { RefreshProvider } from '@/lib/refresh';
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

// A page inside the providers the shell gives it, without the sidebar itself.
export function renderPage(ui: ReactNode, path = '/') {
  return renderWithProviders(
    <RefreshProvider>
      <AiRunProvider>
        <SidebarProvider>{ui}</SidebarProvider>
      </AiRunProvider>
    </RefreshProvider>,
    path
  );
}
