import { Check, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { fetchJson } from '@/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { CLOSED_BY_LABEL } from '@/findings/labels';
import { FindingsTable } from '@/findings/FindingsTable';
import type { FindingView } from '@/lib/findingLogic';
import { PAGE_SIZE, clampPage } from '@/lib/paging';
import { useRefresh } from '@/lib/refresh';
import { useDebounced } from '@/lib/useDebounced';
import { useLatest } from '@/lib/useLatest';
import { PRIORITY_FILTERS } from '@/severity';
import { PageHeader } from '@/shell/PageHeader';
import type { ClosedBy, Finding, FindingsSummary, PendingAnalysis } from '@/types';

const TABS: { value: FindingView; label: string; empty: string }[] = [
  { value: 'attention', label: 'Needs attention', empty: 'Nothing needs your attention.' },
  { value: 'triaging', label: 'Triaging', empty: 'Nothing waiting on triage.' },
  { value: 'closed', label: 'Closed', empty: 'No closed findings.' },
];
const ALL = 'all';

// Known bands only, in display order, so a hand-edited URL can't fail the load.
function normalizePriority(bands: string[]): string {
  return PRIORITY_FILTERS.map((p) => p.value)
    .filter((v) => bands.includes(v))
    .join(',');
}

export function FindingsPage() {
  const { key } = useRefresh();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.value === params.get('tab'))?.value ?? 'attention') as FindingView;
  const q = params.get('q') ?? '';
  const closedBy = (params.get('closed_by') ?? '') as ClosedBy | '';
  const priority = normalizePriority((params.get('priority') ?? '').split(','));
  const page = Math.max(0, Number(params.get('page') ?? 0) || 0);

  // Changing any filter returns to the first page.
  const update = (changes: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(changes)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        if (!('page' in changes)) next.delete('page');
        return next;
      },
      { replace: true }
    );

  const [searchInput, setSearchInput] = useState(q);
  const debounced = useDebounced(searchInput.trim(), 300);
  // Only the debounced text drives the URL.
  useEffect(() => {
    if (debounced !== q) update({ q: debounced || null });
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const summary = useLatest(() => fetchJson<FindingsSummary>('/api/findings-summary'), [key]).data;
  const list = useLatest(() => {
    const p = new URLSearchParams({ view: tab, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
    if (q) p.set('q', q);
    if (tab === 'closed' && closedBy) p.set('closed_by', closedBy);
    if (priority) p.set('priority', priority);
    return fetchJson<{ items: Finding[]; total: number }>(`/api/findings?${p}`);
  }, [tab, q, closedBy, priority, page, key]);
  const recheck = useLatest(
    () =>
      tab === 'triaging'
        ? fetchJson<PendingAnalysis[]>('/api/analysis-requests').then(
            (rows) => new Set(rows.filter((r) => r.is_recheck === 1).map((r) => r.finding_id))
          )
        : Promise.resolve(new Set<number>()),
    [tab, key]
  ).data;

  const total = list.data?.total ?? 0;
  // Step back only when a load says the page is past the end.
  useEffect(() => {
    if (!list.data) return;
    const last = clampPage(page, total);
    if (last !== page) update({ page: last ? String(last) : null });
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data]);

  const counts: Partial<Record<FindingView, number>> = { attention: summary?.attention, triaging: summary?.triaging };
  if (tab === 'closed' && list.data) counts.closed = total;
  const rows = list.data?.items ?? [];
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // A filtered-out list must not read as "nothing needs your attention".
  const filtered = q !== '' || priority !== '' || (tab === 'closed' && closedBy !== '');
  const empty = filtered ? 'No findings match these filters.' : TABS.find((t) => t.value === tab)?.empty;

  return (
    <>
      <PageHeader title="Findings" subtitle="Everything the heuristics flagged, and what became of it" />
      <div className="grid gap-4 p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={tab} onValueChange={(v) => update({ tab: v, closed_by: null })}>
            <TabsList>
              {TABS.map((t) => (
                <TabsTrigger key={t.value} value={t.value} className="gap-2">
                  {t.label}
                  {counts[t.value] !== undefined && (
                    <span className="rounded-full bg-muted-foreground/15 px-1.5 text-xs tabular-nums">{counts[t.value]}</span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="relative min-w-48 flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search findings"
              placeholder="Search key or reason"
              className="pl-8"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <ToggleGroup
            type="multiple"
            variant="outline"
            spacing={0}
            value={priority ? priority.split(',') : []}
            onValueChange={(v) => update({ priority: normalizePriority(v) || null })}
            aria-label="Priority"
          >
            {PRIORITY_FILTERS.map((p) => (
              <ToggleGroupItem key={p.value} value={p.value}>
                {/* The pressed fill alone is too faint to tell on from off. */}
                <Check className="hidden group-data-[state=on]/toggle:block" aria-hidden />
                {p.label} <span className="text-xs text-muted-foreground tabular-nums">{p.range}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {tab === 'closed' && (
            <Select value={closedBy || ALL} onValueChange={(v) => update({ closed_by: v === ALL ? null : v })}>
              <SelectTrigger aria-label="Closed by" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Anyone</SelectItem>
                {(Object.keys(CLOSED_BY_LABEL) as ClosedBy[]).map((c) => (
                  <SelectItem key={c} value={c}>
                    {CLOSED_BY_LABEL[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        <Card className="py-0">
          {list.error && <p className="p-4 text-sm text-destructive">Couldn't load findings: {list.error}</p>}
          {!list.data && !list.error && (
            <div className="grid gap-2 p-4">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          )}
          {list.data && rows.length === 0 && <p className="p-10 text-center text-sm text-muted-foreground">{empty}</p>}
          {rows.length > 0 && (
            <FindingsTable
              rows={rows}
              recheckIds={recheck ?? new Set()}
              onOpen={(fid) => navigate({ pathname: `/findings/${fid}`, search: params.toString() })}
            />
          )}
        </Card>

        {total > 0 && (
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {page * PAGE_SIZE + 1}–{Math.min(total, page * PAGE_SIZE + rows.length)} of {total}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => update({ page: page > 1 ? String(page - 1) : null })}>
                Previous
              </Button>
              <span>
                Page {page + 1} of {pageCount}
              </span>
              <Button variant="outline" size="sm" disabled={page + 1 >= pageCount} onClick={() => update({ page: String(page + 1) })}>
                Next
              </Button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
