import { Outlet } from 'react-router';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { RefreshProvider } from '@/lib/refresh';
import { AppSidebar } from './AppSidebar';
import { CommandPaletteProvider } from './CommandPalette';

export function AppShell({ onSignOut }: { onSignOut: () => void }) {
  return (
    <RefreshProvider>
      {/* Collapsed to icons by default on laptop-and-smaller widths. */}
      <SidebarProvider defaultOpen={typeof window === 'undefined' || window.innerWidth >= 1024}>
        <AppSidebar onSignOut={onSignOut} />
        <CommandPaletteProvider onSignOut={onSignOut}>
          <SidebarInset>
            <Outlet />
          </SidebarInset>
        </CommandPaletteProvider>
      </SidebarProvider>
    </RefreshProvider>
  );
}
