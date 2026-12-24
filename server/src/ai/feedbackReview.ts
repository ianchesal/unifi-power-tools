import { atomically } from '../analysis/pipeline.js';
import {
  insertFeedbackReview,
  type RegistryCandidate,
  type SkippedProposal,
} from '../db/feedbackReviewsStore.js';
import { markFeedbackConsidered } from '../db/findingHistoryStore.js';
import type { LensDb } from '../db/lensDb.js';
import { createProposal, listEntries, listProposals, ProposalError } from '../db/playbookStore.js';
import { createLogger } from '../logger.js';
import { type AiDeps, sanitiser } from './analyzeRequest.js';
import { buildFeedbackInput, type FeedbackInput } from './feedbackInput.js';
import { FEEDBACK_JSON_SCHEMA, type ModelProposal, parseFeedbackReview } from './feedbackSchema.js';
import { type CallOptions, type Completion, OpenRouterError } from './openrouterClient.js';

// One AI review of the operator's unreviewed decisions: one call (retried once
// on unusable output, unless it was cut off), then every proposal is checked
// against the database as it is after the call, the survivors are filed as
// pending proposals, the sent rows are marked reviewed and the review is
// recorded, all in one transaction. A failed call records the review and
// nothing else, so the rows stay unreviewed.

export const FEEDBACK_CALL: CallOptions = {
  schemaName: 'feedback_review',
  schema: FEEDBACK_JSON_SCHEMA,
  maxTokens: 4000,
};

export const FEEDBACK_BATCH = 20;

const MAX_CALLS = 2;

export interface FeedbackResult {
  outcome: 'reviewed' | 'nothing' | 'failed' | { stop: string };
  rows: number;
  created: number;
  skipped: number;
  cost_usd: number;
  error: string | null;
}

type Usage = Completion['usage'];
type ErrorKind = 'account' | 'transient' | 'invalid_output';

class ReviewFailure extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string
  ) {
    super(message);
  }
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Why this proposal must not be filed, or null. Read against the live database,
// which already holds this answer's earlier survivors.
function skipReason(db: LensDb, input: FeedbackInput, p: ModelProposal): string | null {
  if (p.overCap) return p.overCap;
  if (p.op === 'add') {
    if (p.entry_id !== null) return 'add must not name an entry_id';
  } else {
    const active = listEntries(db, { status: 'active' }).some((e) => e.id === p.entry_id);
    if (!active) return `${p.op} names entry ${p.entry_id}, which is not an active entry`;
  }

  const unsentHistory = p.history_ids.filter((id) => !input.sentHistoryIds.has(id));
  const unsentFindings = p.finding_ids.filter((id) => !input.sentFindingIds.has(id));
  if (unsentHistory.length > 0) return `cites history ${unsentHistory.join(', ')}, not sent`;
  if (unsentFindings.length > 0) return `cites finding ${unsentFindings.join(', ')}, not sent`;

  const existing = [
    ...listProposals(db, { status: 'pending' }),
    ...listProposals(db, { status: 'rejected' }),
  ].filter((e) => e.op === p.op);
  if (p.op === 'add') {
    const entry = listEntries(db, { status: 'active' }).find((e) => sameText(e.title, p.title));
    if (entry) return `repeats the title of entry ${entry.id}`;
    const prior = existing.find((e) => sameText(e.title, p.title));
    if (prior) return `repeats ${prior.status} proposal ${prior.id}`;
  } else if (p.op === 'edit') {
    const prior = existing.find(
      (e) => e.entry_id === p.entry_id && e.body.trim() === p.body.trim()
    );
    if (prior) return `repeats ${prior.status} proposal ${prior.id}`;
  } else {
    const prior = existing.find((e) => e.entry_id === p.entry_id);
    if (prior) return `repeats ${prior.status} proposal ${prior.id}`;
  }
  return null;
}

export async function reviewFeedback(deps: AiDeps, nowIso: () => string): Promise<FeedbackResult> {
  const { lensDb, client } = deps;
  const logger = deps.logger ?? createLogger('info');
  const redact = deps.redact ?? ((s: string) => s);
  const sanitise = sanitiser(redact);
  // Proposal text keeps its length and line breaks: it is redacted, not sanitised.
  const keyFree = (p: ModelProposal): ModelProposal => ({
    ...p,
    title: redact(p.title),
    body: redact(p.body),
    rationale: redact(p.rationale),
  });
  const startedAt = nowIso();

  const input = buildFeedbackInput(deps, FEEDBACK_BATCH, startedAt);
  const nothing = (): FeedbackResult => ({
    outcome: 'nothing',
    rows: 0,
    created: 0,
    skipped: 0,
    cost_usd: 0,
    error: null,
  });
  if (!input) return nothing();
  if (input.rows.length === 0) {
    // Every row's finding is gone: nothing to ask about, but nothing to keep either.
    markFeedbackConsidered(lensDb, input.missing, startedAt);
    return nothing();
  }

  const usage: Usage = { tokens_in: 0, tokens_cached: 0, tokens_out: 0, cost_usd: 0 };
  const addUsage = (u: Usage) => {
    usage.tokens_in += u.tokens_in;
    usage.tokens_cached += u.tokens_cached;
    usage.tokens_out += u.tokens_out;
    usage.cost_usd += u.cost_usd;
  };
  const rowsSent = input.rows.length;
  let model = `openrouter:${client.model}`;

  const log = (created: number, skipped: number, error: string | null) =>
    logger.info(
      `AI feedback review: ${rowsSent} rows, ${created} proposals, ${skipped} skipped · ${model} · $${usage.cost_usd.toFixed(4)}${error ? `: ${error}` : ''}`
    );

  try {
    let answer: ReturnType<typeof parseFeedbackReview> | null = null;
    for (let call = 1; call <= MAX_CALLS; call++) {
      let completion: Completion;
      try {
        completion = await client.complete(input.system, input.user, FEEDBACK_CALL);
      } catch (err) {
        // A call can be billed and still fail (a refusal, a cut-off answer).
        if (err instanceof OpenRouterError && err.usage) addUsage(err.usage);
        if (
          err instanceof OpenRouterError &&
          err.kind === 'invalid_output' &&
          err.retryable &&
          call < MAX_CALLS
        ) {
          continue;
        }
        throw err;
      }
      addUsage(completion.usage);
      // The provider names the answering model: it is stored and logged, so redacted.
      model = `openrouter:${redact(completion.model)}`;
      answer = parseFeedbackReview(completion.content);
      if (answer.ok) break;
    }
    if (!answer) throw new Error('no answer after the last call');
    if (!answer.ok) throw new ReviewFailure('invalid_output', answer.message);
    const review = answer;

    const { created, skipped } = atomically(lensDb, () => {
      const at = nowIso();
      const skipped: SkippedProposal[] = [];
      const skip = (p: ModelProposal, reason: string) =>
        skipped.push({
          op: p.op,
          entry_id: p.entry_id,
          title: p.title,
          body: p.body,
          rationale: p.rationale,
          reason: sanitise(reason),
        });
      let created = 0;
      for (const raw of review.proposals) {
        const p = keyFree(raw);
        const reason = skipReason(lensDb, input, p);
        if (reason) {
          skip(p, reason);
          continue;
        }
        try {
          createProposal(
            lensDb,
            {
              op: p.op,
              entry_id: p.entry_id,
              title: p.title,
              body: p.body,
              rationale: p.rationale,
              evidence: { finding_ids: p.finding_ids, history_ids: p.history_ids },
              proposed_by: 'ai',
              proposed_via: model,
            },
            at
          );
          created++;
        } catch (err) {
          if (!(err instanceof ProposalError)) throw err;
          skip(p, err.message);
        }
      }
      for (const raw of review.overLimit) {
        skip(keyFree(raw), 'over limit');
      }

      const toMark = [...input.sentHistoryIds, ...input.missing];
      const marked = markFeedbackConsidered(lensDb, toMark, at);
      if (marked < toMark.length) {
        logger.debug(
          `AI feedback review: ${toMark.length - marked} of ${toMark.length} rows were already reviewed`
        );
      }

      const candidates: RegistryCandidate[] = review.registry_candidates.map((c) => ({
        host: sanitise(c.host),
        port: c.port,
        service: sanitise(c.service),
        why: sanitise(c.why),
      }));
      insertFeedbackReview(lensDb, {
        started_at: startedAt,
        finished_at: at,
        model,
        rows_sent: rowsSent,
        proposals_created: created,
        proposals_skipped: skipped.length,
        ...usage,
        summary: sanitise(review.summary),
        registry_candidates: candidates,
        skipped,
        error: null,
        error_kind: null,
      });
      return { created, skipped: skipped.length };
    });

    log(created, skipped, null);
    return {
      outcome: 'reviewed',
      rows: rowsSent,
      created,
      skipped,
      cost_usd: usage.cost_usd,
      error: null,
    };
  } catch (err) {
    let kind: ErrorKind;
    let error: string;
    if (err instanceof ReviewFailure) {
      kind = err.kind;
      error = sanitise(err.message);
    } else if (err instanceof OpenRouterError) {
      kind =
        err.kind === 'account'
          ? 'account'
          : err.kind === 'invalid_output'
            ? 'invalid_output'
            : 'transient';
      error = sanitise(err.message);
    } else {
      kind = 'transient';
      error = sanitise(`unexpected error: ${err instanceof Error ? err.message : String(err)}`);
    }
    insertFeedbackReview(lensDb, {
      started_at: startedAt,
      finished_at: nowIso(),
      model,
      rows_sent: rowsSent,
      proposals_created: 0,
      proposals_skipped: 0,
      ...usage,
      summary: null,
      registry_candidates: [],
      skipped: [],
      error,
      error_kind: kind,
    });
    log(0, 0, error);
    return {
      outcome: kind === 'account' ? { stop: error } : 'failed',
      rows: rowsSent,
      created: 0,
      skipped: 0,
      cost_usd: usage.cost_usd,
      error,
    };
  }
}
