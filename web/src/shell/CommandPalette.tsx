import {
  BookOpen,
  ClipboardCopy,
  CalendarCheck,
  ChartLine,
  ListChecks,
  LogOut,
  Moon,
  RefreshCw,
  Settings,
  ShieldAlert,
  Wand2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTheme } from 'next-themes';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { fetchJson } from '@/api';
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { ENTITY_ICON, entityName } from '@/findings/entity';
import { findingSummary } from '@/findings/labels';
import type { FindingView } from '@/lib/findingLogic';
import { useRefresh } from '@/lib/refresh';
import { copyTriagePrompt } from '@/lib/triage';
import { useDebounced } from '@/lib/useDebounced';
import { useLatest } from '@/lib/useLatest';
import type { Finding, Playbook } from '@/types';
import { PaletteContext } from './palette-context';

const MAX_FINDINGS = 8;

interface StaticItem {
  group: 'Navigate' | 'Actions';
  label: string;
  icon: LucideIcon;
  run: () => void;
}

// Open findings first, then closed, until MAX_FINDINGS.
async function searchFindings(q: string): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const view of ['attention', 'triaging', 'closed'] as FindingView[]) {
    const p = new URLSearchParams({ view, q, limit: String(MAX_FINDINGS), offset: '0' });
    const { items } = await fetchJson<{ items: Finding[] }>(`/api/findings?${p}`);
    out.push(...items.slice(0, MAX_FINDINGS - out.length));
    if (out.length >= MAX_FINDINGS) break;
  }
  return out;
}

export function CommandPaletteProvider({ onSignOut, children }: { onSignOut: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const { key, refresh } = useRefresh();
  const { resolvedTheme, setTheme } = useTheme();
  const q = useDebounced(query.trim(), 250);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const playbook = useLatest(() => (open ? fetchJson<Playbook>('/api/playbook') : Promise.resolve(null)), [open, key]).data;
  const found = useLatest(() => (open && q ? searchFindings(q) : Promise.resolve([])), [open, q]);

  const go = (to: string) => () => navigate(to);
  const items: StaticItem[] = useMemo(
    () => [
      { group: 'Navigate', label: 'Today', icon: CalendarCheck, run: go('/') },
      { group: 'Navigate', label: 'Findings', icon: ShieldAlert, run: go('/findings') },
      { group: 'Navigate', label: 'Findings: triaging', icon: ListChecks, run: go('/findings?tab=triaging') },
      { group: 'Navigate', label: 'Findings: closed', icon: ListChecks, run: go('/findings?tab=closed') },
      { group: 'Navigate', label: 'Trends', icon: ChartLine, run: go('/trends') },
      { group: 'Navigate', label: 'Playbook', icon: BookOpen, run: go('/playbook') },
      { group: 'Navigate', label: 'Playbook: proposals', icon: BookOpen, run: go('/playbook?tab=proposals') },
      { group: 'Navigate', label: 'Admin', icon: Settings, run: go('/admin') },
      { group: 'Actions', label: 'Refresh', icon: RefreshCw, run: refresh },
      { group: 'Actions', label: 'Copy triage command', icon: ClipboardCopy, run: () => void copyTriagePrompt() },
      {
        group: 'Actions',
        label: resolvedTheme === 'light' ? 'Switch to dark theme' : 'Switch to light theme',
        icon: Moon,
        run: () => setTheme(resolvedTheme === 'light' ? 'dark' : 'light'),
      },
      // Never runs it directly: the admin page asks first.
      { group: 'Actions', label: 'Run rule-triage backfill…', icon: Wand2, run: go('/admin?confirm=backfill') },
      { group: 'Actions', label: 'Sign out', icon: LogOut, run: onSignOut },
    ],
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [resolvedTheme, refresh, onSignOut]
  );

  const needle = query.trim().toLowerCase();
  const matches = (s: string) => !needle || s.toLowerCase().includes(needle);
  const shown = items.filter((i) => matches(i.label));
  const entries = (playbook?.entries ?? []).filter((e) => e.status === 'active' && needle && matches(e.title)).slice(0, 6);
  const findings = found.data ?? [];

  const select = (run: () => void) => {
    setOpen(false);
    setQuery('');
    run();
  };
  const ctx = useMemo(() => ({ open: () => setOpen(true) }), []);

  return (
    <PaletteContext.Provider value={ctx}>
      {children}
      <CommandDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setQuery('');
        }}
        title="Search"
        description="Jump to a page, run an action, or find a finding or playbook entry"
      >
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search findings, entries, pages and actions…" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>{q && found.loading ? 'Searching…' : 'No results.'}</CommandEmpty>
            {q && (found.error || findings.length > 0) && (
              <CommandGroup heading="Findings">
                {found.error && (
                  <CommandItem disabled value="search-failed">
                    Search failed
                  </CommandItem>
                )}
                {findings.map((f) => {
                  const Icon = ENTITY_ICON[f.entity_type];
                  return (
                    <CommandItem key={f.id} value={`finding-${f.id}`} onSelect={() => select(go(`/findings/${f.id}`))}>
                      <Icon />
                      <span className="font-mono">{entityName(f)}</span>
                      <span className="ml-2 truncate text-xs text-muted-foreground">{findingSummary(f)}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
            {entries.length > 0 && (
              <CommandGroup heading="Playbook entries">
                {entries.map((e) => (
                  <CommandItem key={e.id} value={`entry-${e.id}`} onSelect={() => select(go(`/playbook#entry-${e.id}`))}>
                    <BookOpen />
                    {e.title}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {(['Navigate', 'Actions'] as const).map((group) => {
              const list = shown.filter((i) => i.group === group);
              if (list.length === 0) return null;
              return (
                <CommandGroup key={group} heading={group}>
                  {list.map((i) => (
                    <CommandItem key={i.label} value={i.label} onSelect={() => select(i.run)}>
                      <i.icon />
                      {i.label}
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </CommandDialog>
    </PaletteContext.Provider>
  );
}
