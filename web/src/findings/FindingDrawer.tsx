import type { ReactNode } from 'react';
import { fetchJson } from '@/api';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useIsMobile } from '@/hooks/use-mobile';
import { findFindingById } from '@/lib/findingLogic';
import { useRefresh } from '@/lib/refresh';
import { useLatest } from '@/lib/useLatest';
import type { Finding, PendingAnalysis } from '@/types';
import { AnalysisPanel } from './AnalysisPanel';
import { entityName } from './entity';
import { FindingActions } from './FindingActions';
import { FindingIdentity } from './FindingIdentity';
import { HistoryTimeline } from './HistoryTimeline';
import { RawEvents } from './RawEvents';
import { StatusBadges } from './StatusBadges';

// Uses the row from the current list when it's there; otherwise (a deep link,
// or a finding that changed tabs after an action) looks it up. The lookup
// reruns on every refresh, so an action's result shows even for a finding
// that was never in the list, and a result is only used for the id it was
// fetched for, so switching findings never shows the previous one.
function useFinding(id: number | null, rows: Finding[]) {
  const { key } = useRefresh();
  const row = id === null ? undefined : rows.find((f) => f.id === id);
  const lookup = useLatest(
    () =>
      id === null || row
        ? Promise.resolve({ id, finding: row ?? null })
        : findFindingById(id, (view) => fetchJson<Finding[]>(`/api/findings?view=${view}`)).then((finding) => ({ id, finding })),
    [id, row, key]
  );
  const fresh = lookup.data?.id === id ? lookup.data : null;
  return { finding: row ?? fresh?.finding ?? null, loading: !row && !fresh && !lookup.error, error: lookup.error };
}

export function FindingDrawer({
  id,
  rows,
  entryTitles,
  onClose,
  onChanged,
}: {
  id: number | null;
  rows: Finding[];
  entryTitles: ReadonlyMap<number, string>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const isMobile = useIsMobile();
  const { finding, loading, error } = useFinding(id, rows);
  const title = finding ? entityName(finding) : 'Finding';
  const description = finding ? `Finding #${finding.id} · ${finding.status}` : id !== null ? `Finding #${id}` : '';

  let body: ReactNode;
  if (finding) body = <FindingDetail finding={finding} entryTitles={entryTitles} onChanged={onChanged} />;
  else if (loading) body = <Skeleton className="h-40" />;
  else body = <p className="text-sm text-muted-foreground">{error ? `Couldn't load it: ${error}` : 'Finding not found'}</p>;

  const onOpenChange = (open: boolean) => !open && onClose();

  if (isMobile) {
    return (
      <Drawer open={id !== null} onOpenChange={onOpenChange}>
        <DrawerContent className="max-h-[90svh]">
          <DrawerHeader className="text-left">
            <DrawerTitle className="font-mono">{title}</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
          </DrawerHeader>
          <div className="overflow-y-auto px-4 pb-6">{body}</div>
        </DrawerContent>
      </Drawer>
    );
  }
  return (
    <Sheet open={id !== null} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-xl">
        <SheetHeader className="border-b pr-12">
          <SheetTitle className="font-mono break-all">{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-4">{body}</div>
      </SheetContent>
    </Sheet>
  );
}

function FindingDetail({
  finding,
  entryTitles,
  onChanged,
}: {
  finding: Finding;
  entryTitles: ReadonlyMap<number, string>;
  onChanged: () => void;
}) {
  // Only a triaging finding can have a pending (recheck) request.
  const recheck = useLatest(
    () =>
      finding.status === 'triaging'
        ? fetchJson<PendingAnalysis[]>('/api/analysis-requests').then((rows) => rows.some((r) => r.finding_id === finding.id && r.is_recheck === 1))
        : Promise.resolve(false),
    [finding.id, finding.status]
  ).data;
  return (
    <div className="grid gap-5">
      <FindingIdentity finding={finding} badge={<StatusBadges finding={finding} recheck={recheck ?? false} />} />
      <AnalysisPanel finding={finding} entryTitles={entryTitles} />
      <FindingActions key={`${finding.id}-${finding.status}`} finding={finding} onChanged={onChanged} />
      <Separator />
      <Tabs defaultValue="history">
        <TabsList>
          <TabsTrigger value="history">History</TabsTrigger>
          <TabsTrigger value="events">Raw events</TabsTrigger>
        </TabsList>
        <TabsContent value="history" className="pt-3">
          <HistoryTimeline finding={finding} />
        </TabsContent>
        <TabsContent value="events" className="pt-3">
          <RawEvents findingId={finding.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
