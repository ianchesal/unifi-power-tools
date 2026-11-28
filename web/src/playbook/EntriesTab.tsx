import { ChevronRight, MoreHorizontal, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { postJson, putJson } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { relativeTime } from '@/format';
import { cn } from '@/lib/utils';
import type { PlaybookEntry } from '@/types';
import { EntryFormDialog } from './EntryFormDialog';
import { EntryText } from './EntryText';
import { NoteDialog } from './NoteDialog';
import { useAction } from './shared';

function EntryCard({ entry, linked, reload }: { entry: PlaybookEntry; linked: boolean; reload: () => void }) {
  const [mode, setMode] = useState<'edit' | 'retire' | null>(null);
  const [highlight, setHighlight] = useState(linked);
  const { busy, run } = useAction(reload);
  const retired = entry.status === 'retired';
  const close = () => setMode(null);

  useEffect(() => {
    if (!linked) return;
    document.getElementById(`entry-${entry.id}`)?.scrollIntoView({ block: 'center' });
    const t = setTimeout(() => setHighlight(false), 2000);
    return () => clearTimeout(t);
  }, [linked, entry.id]);

  return (
    <Card id={`entry-${entry.id}`} className={cn('gap-3 transition-shadow', highlight && 'ring-2 ring-primary', retired && 'opacity-75')}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-mono">#{entry.id}</span>
          {/* The server reports every retired entry as default, so label active ones only. */}
          {!retired && entry.is_default && <Badge variant="outline">Default</Badge>}
          {retired && <Badge variant="secondary">Retired</Badge>}
          <span title={entry.updated_at}>updated {relativeTime(entry.updated_at) ?? entry.updated_at}</span>
        </div>
        <CardAction>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-7" aria-label={`Actions for entry #${entry.id}`} disabled={busy}>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setMode('edit')}>{retired ? 'Edit and reactivate' : 'Edit'}</DropdownMenuItem>
              {!retired && (
                <DropdownMenuItem variant="destructive" onSelect={() => setMode('retire')}>
                  Retire
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </CardAction>
      </CardHeader>
      <CardContent>
        <EntryText title={entry.title} body={entry.body} />
      </CardContent>
      <EntryFormDialog
        key={`edit-${mode === 'edit'}`}
        open={mode === 'edit'}
        title={retired ? 'Edit and reactivate entry' : 'Edit entry'}
        initial={entry}
        notice={retired ? <p className="text-sm text-muted-foreground">Saving reactivates this entry.</p> : undefined}
        submitLabel={retired ? 'Save and reactivate' : 'Save'}
        busy={busy}
        onSubmit={(title, body) => run(() => putJson(`/api/playbook/entries/${entry.id}`, { title, body }), 'Entry saved', close)}
        onClose={close}
      />
      <NoteDialog
        key={`retire-${mode === 'retire'}`}
        open={mode === 'retire'}
        title="Retire this entry?"
        description={`Triage stops relying on “${entry.title}”. It stays in the change log and can be reactivated by editing it.`}
        placeholder="Why retire it? (optional)"
        confirmLabel="Retire"
        busy={busy}
        onConfirm={(note) => run(() => postJson(`/api/playbook/entries/${entry.id}/retire`, note ? { note } : {}), 'Entry retired', close)}
        onClose={close}
      />
    </Card>
  );
}

export function EntriesTab({ entries, linkedId, reload }: { entries: PlaybookEntry[]; linkedId: number | null; reload: () => void }) {
  const [adding, setAdding] = useState(false);
  const { busy, run } = useAction(reload);
  const active = entries.filter((e) => e.status === 'active');
  const retired = entries.filter((e) => e.status === 'retired');
  // Collapsed unless the page was opened on a link to one of these entries.
  const linksRetired = retired.some((e) => e.id === linkedId);
  const [retiredOpen, setRetiredOpen] = useState(linksRetired);
  // A later link to a retired entry opens the list too (adjusted during render).
  const [openedFor, setOpenedFor] = useState(linksRetired ? linkedId : null);
  if (linksRetired && openedFor !== linkedId) {
    setOpenedFor(linkedId);
    setRetiredOpen(true);
  }

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {active.length} active entr{active.length === 1 ? 'y' : 'ies'}
        </p>
        <Button size="sm" onClick={() => setAdding(true)}>
          <Plus />
          Add entry
        </Button>
      </div>
      {active.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No active entries.</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {active.map((e) => (
          <EntryCard key={e.id} entry={e} linked={e.id === linkedId} reload={reload} />
        ))}
      </div>
      {retired.length > 0 && (
        <Collapsible open={retiredOpen} onOpenChange={setRetiredOpen}>
          <CollapsibleTrigger className="group inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ChevronRight className="size-4 transition-transform group-data-[state=open]:rotate-90" aria-hidden />
            Retired ({retired.length})
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-3 grid gap-3 lg:grid-cols-2">
            {retired.map((e) => (
              <EntryCard key={e.id} entry={e} linked={e.id === linkedId} reload={reload} />
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
      <EntryFormDialog
        key={`add-${adding}`}
        open={adding}
        title="Add entry"
        description="Site knowledge triage can rely on. Be specific: hosts, ports, signatures, CIDRs."
        submitLabel="Add entry"
        busy={busy}
        onSubmit={(title, body) => run(() => postJson('/api/playbook/proposals', { title, body }), 'Entry added', () => setAdding(false))}
        onClose={() => setAdding(false)}
      />
    </div>
  );
}
