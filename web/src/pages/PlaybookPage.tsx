import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { fetchJson } from '@/api';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useRefresh } from '@/lib/refresh';
import { useLatest } from '@/lib/useLatest';
import { ChangeLogTab } from '@/playbook/ChangeLogTab';
import { EntriesTab } from '@/playbook/EntriesTab';
import { ProposalsTab } from '@/playbook/ProposalsTab';
import { RegistryTab } from '@/playbook/RegistryTab';
import { PageHeader } from '@/shell/PageHeader';
import type { Playbook, PlaybookProposal } from '@/types';

type Tab = 'proposals' | 'entries' | 'changelog' | 'registry';
const TABS: Tab[] = ['proposals', 'entries', 'changelog', 'registry'];

export function PlaybookPage() {
  const { key, refresh } = useRefresh();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // A #entry-N link (a finding's "Relied on", the palette) shows that entry;
  // choosing a tab drops the hash so the link no longer pins Entries.
  const m = /^#entry-(\d+)$/.exec(hash);
  const linkedId = m ? Number(m[1]) : null;

  const { data, error } = useLatest(
    () => Promise.all([fetchJson<Playbook>('/api/playbook'), fetchJson<PlaybookProposal[]>('/api/playbook/proposals')]),
    [key]
  );
  const [playbook, proposals] = data ?? [null, []];
  const pending = proposals.filter((p) => p.status === 'pending');
  const decided = proposals
    .filter((p) => p.status !== 'pending')
    .sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? '') || b.id - a.id);

  const asked = params.get('tab') as Tab | null;
  const tab: Tab =
    linkedId !== null ? 'entries' : asked && TABS.includes(asked) ? asked : pending.length > 0 ? 'proposals' : 'entries';

  return (
    <>
      <PageHeader title="Playbook" subtitle="Site knowledge the AI triage relies on. Nothing changes until you approve it." />
      <div className="p-4 md:p-6">
        {error && <p className="text-sm text-destructive">Couldn't load the playbook: {error}</p>}
        {!data && !error && <Skeleton className="h-64" />}
        {playbook && (
          <Tabs value={tab} onValueChange={(v) => navigate({ search: `?tab=${v}`, hash: '' }, { replace: true })} className="gap-4">
            <TabsList>
              <TabsTrigger value="proposals" className="gap-2">
                Proposals
                {pending.length > 0 && <span className="rounded-full bg-primary/15 px-1.5 text-xs text-primary tabular-nums">{pending.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="entries">Entries</TabsTrigger>
              <TabsTrigger value="changelog">Change log</TabsTrigger>
              <TabsTrigger value="registry">Registry</TabsTrigger>
            </TabsList>
            <TabsContent value="proposals">
              <ProposalsTab
                pending={pending}
                unreviewed={playbook.unreviewed_feedback}
                lastReview={playbook.last_feedback_review}
                reload={refresh}
              />
            </TabsContent>
            <TabsContent value="entries">
              <EntriesTab entries={playbook.entries} linkedId={linkedId} reload={refresh} />
            </TabsContent>
            <TabsContent value="changelog">
              <Card className="py-0">
                <ChangeLogTab decided={decided} />
              </Card>
            </TabsContent>
            <TabsContent value="registry">
              <Card className="py-0">
                <RegistryTab registry={playbook.registry} />
              </Card>
            </TabsContent>
          </Tabs>
        )}
      </div>
    </>
  );
}
