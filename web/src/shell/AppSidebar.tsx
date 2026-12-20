import { BookOpen, CalendarCheck, ChartLine, LogOut, Moon, Settings, ShieldAlert, ShieldCheck, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useEffect, useState } from 'react';
import { NavLink } from 'react-router';
import { fetchJson } from '@/api';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { healthLabel, useHealth } from '@/lib/health';
import { useRefresh } from '@/lib/refresh';
import type { Tone } from '@/lib/findingLogic';
import { cn } from '@/lib/utils';
import type { FindingsSummary, PlaybookProposal } from '@/types';

function useNavCounts(refreshKey: number) {
  const [attention, setAttention] = useState<number | null>(null);
  const [proposals, setProposals] = useState<number | null>(null);
  useEffect(() => {
    // A failed refresh keeps the last good count.
    fetchJson<FindingsSummary>('/api/findings-summary')
      .then((s) => setAttention(s.attention))
      .catch(() => {});
    fetchJson<PlaybookProposal[]>('/api/playbook/proposals?status=pending')
      .then((rows) => setProposals(rows.filter((p) => p.status === 'pending').length))
      .catch(() => {});
  }, [refreshKey]);
  return { attention, proposals };
}

// The sidebar is dark in both themes, so its dots don't follow the page's.
const NAV_DOT: Record<Tone, string> = { good: 'bg-[#7fd6a6]', warning: 'bg-[#ffb573]', critical: 'bg-[#ff9c94]', muted: 'bg-[#adb1b6]' };

const NAV = [
  { to: '/', label: 'Today', icon: CalendarCheck, end: true },
  { to: '/findings', label: 'Findings', icon: ShieldAlert, count: 'attention' },
  { to: '/trends', label: 'Trends', icon: ChartLine },
  { to: '/playbook', label: 'Playbook', icon: BookOpen, count: 'proposals' },
  { to: '/admin', label: 'Admin', icon: Settings },
] as const;

export function AppSidebar({ onSignOut }: { onSignOut: () => void }) {
  const { key } = useRefresh();
  const counts = useNavCounts(key);
  const health = healthLabel(useHealth(key));
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme !== 'light';

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex items-center gap-2 px-1 py-1.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground">
            <ShieldCheck className="size-4" />
          </div>
          <div className="grid leading-tight group-data-[collapsible=icon]:hidden">
            <span className="text-sm font-semibold">Power Tools</span>
            <span className="text-xs text-sidebar-foreground/75">UniFi security</span>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV.map((item) => {
                const n = 'count' in item ? counts[item.count] : null;
                return (
                  <SidebarMenuItem key={item.to}>
                    <NavLink to={item.to} end={'end' in item}>
                      {({ isActive }) => (
                        <SidebarMenuButton asChild isActive={isActive} tooltip={item.label}>
                          <span>
                            <item.icon />
                            <span>{item.label}</span>
                            {n ? (
                              <span className="ml-auto text-sm font-semibold tabular-nums">
                                {n}
                              </span>
                            ) : null}
                          </span>
                        </SidebarMenuButton>
                      )}
                    </NavLink>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip={health.text} className="cursor-default hover:bg-transparent">
              <span className={cn('mx-1 size-2 shrink-0 rounded-full', NAV_DOT[health.tone])} />
              <span>{health.text}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip={dark ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={() => setTheme(dark ? 'light' : 'dark')}
            >
              {dark ? <Sun /> : <Moon />}
              <span>{dark ? 'Light theme' : 'Dark theme'}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="Sign out" onClick={onSignOut}>
              <LogOut />
              <span>Sign out</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
