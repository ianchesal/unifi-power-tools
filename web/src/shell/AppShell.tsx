import { Outlet } from 'react-router';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { RefreshProvider } from '@/lib/refresh';
import { AppSidebar } from './AppSidebar';

export function AppShell({ onSignOut }: { onSignOut: () => void }) {
  return (
    <RefreshProvider>
      <SidebarProvider>
        <AppSidebar onSignOut={onSignOut} />
        <SidebarInset>
          <Outlet />
        </SidebarInset>
      </SidebarProvider>
    </RefreshProvider>
  );
}
