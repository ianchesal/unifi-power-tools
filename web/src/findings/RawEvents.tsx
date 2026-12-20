import { ExternalLink } from 'lucide-react';
import { fetchJson } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { useRefresh } from '@/lib/refresh';
import { useLatest } from '@/lib/useLatest';
import { TONE_BADGE } from '@/lib/tone';

interface StoredEvent {
  id: number;
  received_at: string;
  category: string;
  severity: number | null;
  source_ip: string | null;
  // Client-finding activity: the LAN host UniFi named instead of an IP (MAC as fallback label).
  source_client_name?: string | null;
  source_client_mac?: string | null;
  dest_ip: string | null;
  action: string | null;
  signature: string | null;
  message: string | null;
  raw: string;
}

const UNIFI_REFERENCE_RE = /(?:^|\s)UNIFIreference=(\S+)/;

export function RawEvents({ findingId }: { findingId: number }) {
  const { key } = useRefresh();
  const { data, error } = useLatest(() => fetchJson<StoredEvent[]>(`/api/findings/${findingId}/activity`), [findingId, key]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return <Skeleton className="h-32" />;
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No raw events found.</p>;
  return (
    <div className="grid gap-3">
      {data.map((e) => {
        const reference = e.raw.match(UNIFI_REFERENCE_RE)?.[1] ?? null;
        const source = e.source_ip ?? e.source_client_name ?? e.source_client_mac;
        return (
          <div key={e.id} className="grid gap-1.5 rounded-md border p-3 text-sm">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <time dateTime={e.received_at}>{new Date(e.received_at).toLocaleString()}</time>
              {e.action && (
                <Badge variant="outline" className={e.action === 'blocked' ? TONE_BADGE.good : TONE_BADGE.warning}>
                  {e.action}
                </Badge>
              )}
            </div>
            {(source || e.dest_ip) && (
              <div className="font-mono text-xs">
                {source ?? '—'} → {e.dest_ip ?? '—'}
              </div>
            )}
            {e.signature && <div className="font-medium">{e.signature}</div>}
            {e.message && <p className="text-muted-foreground">{e.message}</p>}
            <div className="flex items-center gap-3">
              {reference && (
                <a href={reference} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-info hover:underline">
                  Reference
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              )}
              <Collapsible className="w-full">
                <CollapsibleTrigger className="text-xs text-muted-foreground hover:text-foreground">Raw CEF</CollapsibleTrigger>
                <CollapsibleContent>
                  <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 font-mono text-xs whitespace-pre-wrap break-all">{e.raw}</pre>
                </CollapsibleContent>
              </Collapsible>
            </div>
          </div>
        );
      })}
    </div>
  );
}
