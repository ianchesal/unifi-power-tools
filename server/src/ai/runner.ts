import type { Finding } from '../analysis/findings.js';
import {
  getAnalysisRequest,
  getPendingAnalysisRequests,
  type PendingAnalysisRow,
} from '../db/analysisRequestsStore.js';
import { entityActivitySummary } from '../db/eventQueries.js';
import type { EventsDb } from '../db/eventsDb.js';
import { countPendingFeedback } from '../db/findingHistoryStore.js';
import type { LensDb } from '../db/lensDb.js';
import { createLogger } from '../logger.js';
import {
  type AiDeps,
  type AnalysisResult,
  analyzeRequestDetailed,
  sanitiser,
} from './analyzeRequest.js';
import { type AiClient, AiError, type CallOptions } from './client.js';
import { type FeedbackResult, reviewFeedback } from './feedbackReview.js';

// One log line per request, so the server log says what a run did without the
// database. `error` was sanitised by the analyzer: one line, key-free, bounded.
export function requestLine(
  requestId: number,
  findingId: number | null,
  result: AnalysisResult,
  model: string,
  costUsd: number
): string {
  const outcome =
    typeof result.outcome === 'object'
      ? 'stopped the run'
      : result.outcome === 'attention'
        ? 'needs you'
        : result.outcome;
  const finding = findingId === null ? '' : ` (finding ${findingId})`;
  const error = result.error ? `: ${result.error}` : '';
  return `AI run: request ${requestId}${finding} ${outcome} · ${model} · $${costUsd.toFixed(4)}${error}`;
}

// One AI job at a time: an analysis run, over the queue or one request,
// sequentially, or a feedback review. Status lives in memory: verdicts are in
// the database, so losing it on a restart loses nothing.

const QUEUE_RUN_LIMIT = 25;

export interface RunStatus {
  state: 'idle' | 'running';
  kind: 'queue' | 'single' | 'feedback' | null;
  request_id: number | null;
  started_at: string | null;
  finished_at: string | null;
  total: number;
  done: number;
  closed: number;
  attention: number;
  rejected: number;
  failed: number;
  skipped: number;
  ineligible: number;
  cost_usd: number;
  first_error: string | null;
  // A feedback review's counts once it has finished; null for analysis runs.
  feedback: { rows_sent: number; proposals_created: number; proposals_skipped: number } | null;
}

// A rejected request stays out of queue runs until an event for its finding's
// entity arrives after the rejection: without new evidence the model would be
// paid to give the same refused answer.
function isUndecided(eventsDb: EventsDb, r: PendingAnalysisRow): boolean {
  if (r.last_error_kind !== 'rejected' || r.rejected_at === null) return false;
  const entityType = r.entity_type as Finding['entity_type'];
  return entityActivitySummary(eventsDb, entityType, r.entity_key, r.rejected_at).total === 0;
}

export function undecidedRequests(lensDb: LensDb, eventsDb: EventsDb): PendingAnalysisRow[] {
  return getPendingAnalysisRequests(lensDb).filter((r) => isUndecided(eventsDb, r));
}

// Severity order, except that requests whose last attempt hit an account-level
// 4xx go last: a real account problem still stops the run on its first call,
// but a 4xx caused by one request's content can't pin the top of the queue.
export function eligibleRequests(
  lensDb: LensDb,
  eventsDb: EventsDb,
  limit = QUEUE_RUN_LIMIT
): PendingAnalysisRow[] {
  const eligible = getPendingAnalysisRequests(lensDb).filter((r) => !isUndecided(eventsDb, r));
  const accountFailed = (r: PendingAnalysisRow) => r.last_error_kind === 'account';
  return [...eligible.filter((r) => !accountFailed(r)), ...eligible.filter(accountFailed)].slice(
    0,
    limit
  );
}

const IDLE: RunStatus = {
  state: 'idle',
  kind: null,
  request_id: null,
  started_at: null,
  finished_at: null,
  total: 0,
  done: 0,
  closed: 0,
  attention: 0,
  rejected: 0,
  failed: 0,
  skipped: 0,
  ineligible: 0,
  cost_usd: 0,
  first_error: null,
  feedback: null,
};

export function createAiRunner(deps: AiDeps): {
  status(): RunStatus;
  start(opts: { requestId?: number }): RunStatus | 'busy';
  startFeedback(): RunStatus | 'busy' | 'nothing';
  idle(): Promise<void>;
} {
  const logger = deps.logger ?? createLogger('info');
  // Only the error's message is logged, cleaned the way stored errors are.
  const sanitise = sanitiser(deps.redact ?? ((s) => s));
  const errorText = (err: unknown) => sanitise(err instanceof Error ? err.message : String(err));
  const nowIso = () => new Date().toISOString();
  let current: RunStatus = { ...IDLE };
  let running: Promise<void> = Promise.resolve();

  function tally(status: RunStatus, result: AnalysisResult): void {
    status.done++;
    const { outcome, error } = result;
    if (typeof outcome === 'object') status.failed++;
    else status[outcome]++;
    if (error !== null) status.first_error ??= error;
  }

  async function run(status: RunStatus, ids: number[]): Promise<void> {
    // The model that last answered: with a router slug it differs per call.
    let answeredBy: string | null = null;
    // Counts what this run spends, call by call, whatever becomes of the request.
    const client: AiClient = {
      provider: deps.client.provider,
      model: deps.client.model,
      complete: async (system: string, user: string, opts?: CallOptions) => {
        try {
          const completion = await deps.client.complete(system, user, opts);
          status.cost_usd += completion.usage.cost_usd;
          answeredBy = completion.model;
          return completion;
        } catch (err) {
          if (err instanceof AiError && err.usage) status.cost_usd += err.usage.cost_usd;
          throw err;
        }
      },
    };
    const runDeps: AiDeps = { ...deps, client, logger };
    try {
      for (const id of ids) {
        const findingId = getAnalysisRequest(deps.lensDb, id)?.finding_id ?? null;
        const costBefore = status.cost_usd;
        answeredBy = null;
        let result: AnalysisResult;
        try {
          result = await analyzeRequestDetailed(runDeps, id, nowIso);
        } catch (err) {
          // The analyzer records its own failures; this is recording itself failing.
          logger.error(`AI run: request ${id} could not be processed: ${errorText(err)}`);
          result = { outcome: 'failed', error: 'the request could not be processed' };
        }
        tally(status, result);
        logger.info(
          requestLine(
            id,
            findingId,
            result,
            answeredBy ?? deps.client.model,
            status.cost_usd - costBefore
          )
        );
        if (typeof result.outcome === 'object') break;
      }
    } catch (err) {
      logger.error(`AI run failed: ${errorText(err)}`);
      status.first_error ??= 'the run stopped on an internal error';
    } finally {
      status.state = 'idle';
      status.finished_at = nowIso();
      logger.info(
        `AI run finished: ${status.done}/${status.total} done, ${status.closed} closed, ` +
          `${status.attention} need you, ${status.rejected} rejected, ${status.failed} failed, ` +
          `${status.skipped} skipped, $${status.cost_usd.toFixed(4)}`
      );
    }
  }

  function start(opts: { requestId?: number }): RunStatus | 'busy' {
    if (current.state === 'running') return 'busy';
    const single = opts.requestId !== undefined;
    const ids = single
      ? [opts.requestId as number]
      : eligibleRequests(deps.lensDb, deps.eventsDb).map((r) => r.id);
    current = {
      ...IDLE,
      state: 'running',
      kind: single ? 'single' : 'queue',
      request_id: single ? (opts.requestId as number) : null,
      started_at: nowIso(),
      total: ids.length,
      ineligible: single ? 0 : undecidedRequests(deps.lensDb, deps.eventsDb).length,
    };
    const initial = { ...current };
    running = run(current, ids);
    return initial;
  }

  async function runFeedback(status: RunStatus): Promise<void> {
    let result: FeedbackResult;
    try {
      // The review logs its own line, with the error cleaned by the same redact.
      result = await reviewFeedback({ ...deps, logger }, nowIso);
    } catch (err) {
      logger.error(`AI feedback review could not be processed: ${errorText(err)}`);
      result = {
        outcome: 'failed',
        rows: 0,
        created: 0,
        skipped: 0,
        cost_usd: 0,
        error: 'the review could not be processed',
      };
    }
    status.done = 1;
    status.cost_usd = result.cost_usd;
    status.first_error = result.error;
    // Reviewed elsewhere between the press and the call: like an analysis
    // request answered meanwhile, it is skipped.
    if (result.outcome === 'nothing') status.skipped = 1;
    else if (result.outcome !== 'reviewed') status.failed = 1;
    status.feedback = {
      rows_sent: result.rows,
      proposals_created: result.created,
      proposals_skipped: result.skipped,
    };
    status.state = 'idle';
    status.finished_at = nowIso();
  }

  function startFeedback(): RunStatus | 'busy' | 'nothing' {
    if (current.state === 'running') return 'busy';
    if (countPendingFeedback(deps.lensDb) === 0) return 'nothing';
    current = { ...IDLE, state: 'running', kind: 'feedback', started_at: nowIso(), total: 1 };
    const initial = { ...current };
    running = runFeedback(current);
    return initial;
  }

  return {
    status: () => ({ ...current }),
    start,
    startFeedback,
    idle: () => running,
  };
}
