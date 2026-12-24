import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiError, errorMessage, fetchJson, postJson } from '@/api';
import { formatUsd } from '@/format';
import type { AiRunInfo, RunStatus } from '@/types';
import { useRefresh } from './refresh';

const POLL_MS = 2000;

interface AiRun {
  info: AiRunInfo | null;
  // busyMessage replaces the toast shown when a run is already going.
  start: (body?: { request_id: number }, busyMessage?: string) => Promise<void>;
  // Sends the unreviewed feedback to the AI provider, under the same one-job lock.
  startFeedback: () => Promise<void>;
}

const AiRunContext = createContext<AiRun>({ info: null, start: async () => {}, startFeedback: async () => {} });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function announceFeedback(run: RunStatus) {
  const fb = run.feedback;
  if (run.failed > 0) {
    // The call failed: nothing was filed or marked, whatever was sent.
    toast.warning(`The feedback review failed · ${formatUsd(run.cost_usd)}`);
  } else if (!fb || fb.rows_sent === 0) {
    // Every row's finding was gone, or another session reviewed them: no call was made.
    toast.info('Nothing left to review');
  } else {
    const skipped = fb.proposals_skipped > 0 ? `, ${fb.proposals_skipped} skipped` : '';
    const summary = `Reviewed ${plural(fb.rows_sent, 'decision')}: ${plural(fb.proposals_created, 'proposal')}${skipped} · ${formatUsd(run.cost_usd)}`;
    if (fb.proposals_skipped > 0 || run.first_error) toast.warning(summary);
    else toast.success(summary);
  }
  if (run.first_error) toast.error(run.first_error);
}

function announce(run: RunStatus) {
  // No start time: the server restarted mid-run and has nothing to report.
  if (run.started_at === null) return;
  if (run.kind === 'feedback') return announceFeedback(run);
  const failed = run.failed > 0 ? `, ${run.failed} failed` : '';
  const skipped = run.ineligible > 0 ? ` · ${run.ineligible} skipped as undecided` : '';
  const summary = `Analyzed ${run.done}: ${run.closed} closed, ${run.attention} need you, ${run.rejected} rejected${failed} · ${formatUsd(run.cost_usd)}${skipped}`;
  // A run that failed somewhere isn't reported as a success.
  if (run.failed > 0 || run.first_error) toast.warning(summary);
  else toast.success(summary);
  if (run.first_error) toast.error(run.first_error);
}

// One poller for the whole app, so a run is followed and summed up once however
// many buttons are on the page. Sits inside RefreshProvider.
export function AiRunProvider({ children }: { children: ReactNode }) {
  const { key, refresh } = useRefresh();
  const [info, setInfo] = useState<AiRunInfo | null>(null);
  const lastState = useRef<RunStatus['state'] | null>(null);
  // Order of answers, so a status read before a run started can't end it.
  const issued = useRef(0);
  const applied = useRef(0);

  const load = useCallback(() => {
    const seq = ++issued.current;
    fetchJson<AiRunInfo>('/api/ai/run').then(
      (next) => {
        if (seq < applied.current) return;
        applied.current = seq;
        const was = lastState.current;
        lastState.current = next.run?.state ?? null;
        setInfo(next);
        if (was === 'running' && next.run?.state === 'idle') {
          announce(next.run);
          refresh();
        }
      },
      // The controls stay as they were; the next refresh or poll tries again.
      () => {}
    );
  }, [refresh]);

  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [load, key]);

  const running = info?.run?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [running, load]);

  const start = useCallback<AiRun['start']>(
    async (body, busyMessage = 'A run is already in progress') => {
      try {
        const run = await postJson<RunStatus>('/api/ai/run', body);
        applied.current = ++issued.current;
        lastState.current = run.state;
        setInfo((i) => i && { ...i, run });
      } catch (err) {
        // The server's two 409s: the request was answered elsewhere, or a run is going.
        if (err instanceof ApiError && err.status === 409) {
          if (err.message === 'request is not pending') {
            toast.info('Already decided — refreshing');
            refresh();
            return;
          }
          toast.info(busyMessage);
        } else toast.error(errorMessage(err));
        // Another tab's run, perhaps: pick it up.
        load();
      }
    },
    [load, refresh]
  );

  const startFeedback = useCallback(async () => {
    try {
      const run = await postJson<RunStatus>('/api/ai/feedback-review', {});
      applied.current = ++issued.current;
      lastState.current = run.state;
      setInfo((i) => i && { ...i, run });
    } catch (err) {
      // Reviewed meanwhile, by another tab or a Claude Code session.
      if (err instanceof ApiError && err.status === 422) {
        toast.info('Nothing to review — refreshing');
        refresh();
        return;
      }
      if (err instanceof ApiError && err.status === 409) toast.info('A run is already in progress');
      else toast.error(errorMessage(err));
      load();
    }
  }, [load, refresh]);

  const value = useMemo(() => ({ info, start, startFeedback }), [info, start, startFeedback]);
  return <AiRunContext.Provider value={value}>{children}</AiRunContext.Provider>;
}

export function useAiRun(): AiRun {
  return useContext(AiRunContext);
}
