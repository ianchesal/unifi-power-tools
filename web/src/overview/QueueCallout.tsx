import { Check, Copy, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { relativeTime } from '@/format';
import { TRIAGE_PROMPT, copyTriagePrompt } from '@/lib/triage';
import type { QueueStats } from '@/types';

export function QueueCallout({ queue }: { queue: QueueStats | null }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  if (!queue) return null;

  if (queue.count === 0) {
    const last = relativeTime(queue.last_answered_at);
    return (
      <p className="text-sm text-muted-foreground">
        {last ? `Queue empty · last AI analysis ${last}` : 'Queue empty · no AI analysis yet'}
      </p>
    );
  }

  const oldest = relativeTime(queue.oldest_created_at);
  return (
    <Card className="flex-row flex-wrap items-center gap-3 border-info/30 bg-info/5 px-5 py-3">
      <Sparkles className="size-4 text-info" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <Link to="/findings?tab=triaging" className="font-medium hover:underline">
          {queue.count} finding{queue.count === 1 ? '' : 's'} waiting for AI analysis
        </Link>
        {oldest && <span className="text-muted-foreground"> · oldest {oldest}</span>}
        <span className="text-muted-foreground"> · run </span>
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{TRIAGE_PROMPT}</code>
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={async () => setCopied(await copyTriagePrompt())}
        aria-label={copied ? 'Copied' : 'Copy command'}
      >
        {copied ? <Check /> : <Copy />}
        {copied ? 'Copied' : 'Copy command'}
      </Button>
    </Card>
  );
}
