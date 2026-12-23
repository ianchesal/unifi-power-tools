import { Check, CircleAlert, Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { AnalyzeQueueButton } from '@/findings/AnalyzeQueueButton';
import { undecidedTitle } from '@/findings/labels';
import { relativeTime } from '@/format';
import { useAiRun } from '@/lib/aiRun';
import { type Health, healthLabel } from '@/lib/health';
import { TRIAGE_PROMPT } from '@/lib/triage';
import type { FindingsSummary, QueueStats } from '@/types';
import { CopyTriageButton } from './CopyTriageButton';
import { UndecidedLinks } from './UndecidedList';

const DAY_MS = 24 * 60 * 60 * 1000;

function Row({ state, title, children, action }: { state: 'ok' | 'wait' | 'problem'; title: string; children: ReactNode; action?: ReactNode }) {
  const Icon = { ok: Check, wait: Clock, problem: CircleAlert }[state];
  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-t py-3.5 sm:grid-cols-[1.25rem_minmax(0,1fr)_auto]">
      <Icon className={state === 'problem' ? 'size-5 text-critical' : 'size-5'} aria-hidden />
      <div>
        <h3 className="font-semibold">{title}</h3>
        <div className="text-sm text-muted-foreground">{children}</div>
      </div>
      {action && <div className="col-start-2 sm:col-start-3">{action}</div>}
    </li>
  );
}

// An empty list is only good news if the service is working, so this shows
// the evidence for it, and says so when the evidence isn't there.
export function AllClear({ health, summary, queue }: { health: Health | null; summary: FindingsSummary | null; queue: QueueStats | null }) {
  const last = summary?.last_event_at ?? null;
  const listening = health?.status === 'ok';
  const recent = last !== null && Date.now() - Date.parse(last) < DAY_MS;
  const checked = health !== null && summary !== null && queue !== null;
  const closed = summary?.closed_last_7d;
  const total = closed ? closed.rule + closed.ai + closed.human + closed.system : 0;
  // With server-side AI on, the queue button replaces the Claude Code handoff.
  const aiOn = useAiRun().info?.ai_enabled === true;

  let ingest: ReactNode = null;
  if (health && !listening) {
    ingest = (
      <Row state="problem" title="New events are not being recorded">
        {healthLabel(health).text}. Check the service's logs; findings can't appear until this is fixed.
      </Row>
    );
  } else if (health && summary) {
    if (!last)
      ingest = (
        <Row state="problem" title="No events received yet">
          Syslog is listening. In UniFi Network, point the SIEM or remote syslog server setting at this host.
        </Row>
      );
    else
      ingest = (
        <Row state={recent ? 'ok' : 'problem'} title={recent ? 'Events are arriving' : 'No events in the last 24 hours'}>
          Syslog is listening. The last event arrived {relativeTime(last)}.
        </Row>
      );
  }

  let intro = 'Checking that events are arriving…';
  if (checked) {
    if (!listening || !recent) intro = "But events may not be reaching the service, so don't rely on this yet.";
    else if (queue.count > 0) intro = 'Some findings are still waiting for AI and may need you later.';
    else intro = 'Events are arriving and every finding has been decided.';
  }

  return (
    <Card className="gap-5 p-6" role="region" aria-labelledby="clear-title">
      <div>
        <h2 id="clear-title" className="text-2xl font-semibold">
          Nothing needs you
        </h2>
        <p className="text-sm text-muted-foreground">{intro}</p>
      </div>
      <ul>
        {ingest}
        {queue &&
          (queue.count > 0 ? (
            <Row
              state="wait"
              title={`${queue.count} finding${queue.count === 1 ? ' is' : 's are'} waiting for AI, the oldest from ${relativeTime(queue.oldest_created_at) ?? 'an unknown time'}`}
              action={
                <div className="flex flex-wrap gap-2">
                  <AnalyzeQueueButton queue={queue} />
                  <CopyTriageButton />
                </div>
              }
            >
              {!aiOn && (
                <>
                  Run <code className="font-mono break-all text-foreground">{TRIAGE_PROMPT}</code> in Claude Code.
                </>
              )}
            </Row>
          ) : (
            <Row state="ok" title="Nothing is waiting for AI">
              {queue.last_answered_at ? `The last AI analysis was ${relativeTime(queue.last_answered_at)}.` : 'No AI analysis has run yet.'}
            </Row>
          ))}
        {queue && queue.undecided.length > 0 && (
          <Row state="wait" title={undecidedTitle(queue.undecided.length)}>
            <UndecidedLinks requests={queue.undecided} />
          </Row>
        )}
        {closed && (
          <Row
            state="ok"
            title={`${total} finding${total === 1 ? '' : 's'} closed in the last 7 days`}
            action={
              total > 0 && (
                <Button variant="outline" asChild>
                  <Link to="/findings?tab=closed">Review them</Link>
                </Button>
              )
            }
          >
            {closed.rule} by rules, {closed.ai} by AI, {closed.human} by you.
          </Row>
        )}
      </ul>
    </Card>
  );
}
