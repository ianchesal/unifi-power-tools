import type { LensDb } from './lensDb.js';
import type { ProposalOp } from './playbookStore.js';

// One row per AI review of operator feedback: what it cost and what came of it.

export interface RegistryCandidate {
  host: string;
  port: number | null;
  service: string;
  why: string;
}

export interface SkippedProposal {
  op: ProposalOp;
  entry_id: number | null;
  title: string;
  body: string;
  rationale: string;
  reason: string;
}

export interface FeedbackReview {
  id: number;
  started_at: string;
  finished_at: string;
  model: string;
  rows_sent: number;
  proposals_created: number;
  proposals_skipped: number;
  tokens_in: number;
  tokens_cached: number;
  tokens_out: number;
  cost_usd: number;
  summary: string | null;
  registry_candidates: RegistryCandidate[];
  skipped: SkippedProposal[];
  error: string | null;
  error_kind: string | null;
}

type ReviewRow = Omit<FeedbackReview, 'registry_candidates' | 'skipped'> & {
  registry_candidates: string;
  skipped: string;
};

function toReview(row: ReviewRow): FeedbackReview {
  return {
    ...row,
    registry_candidates: JSON.parse(row.registry_candidates) as RegistryCandidate[],
    skipped: JSON.parse(row.skipped) as SkippedProposal[],
  };
}

export function insertFeedbackReview(db: LensDb, r: Omit<FeedbackReview, 'id'>): FeedbackReview {
  const row = db.conn
    .prepare(
      `INSERT INTO ai_feedback_reviews
         (started_at, finished_at, model, rows_sent, proposals_created, proposals_skipped,
          tokens_in, tokens_cached, tokens_out, cost_usd, summary, registry_candidates,
          skipped, error, error_kind)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
    )
    .get(
      r.started_at,
      r.finished_at,
      r.model,
      r.rows_sent,
      r.proposals_created,
      r.proposals_skipped,
      r.tokens_in,
      r.tokens_cached,
      r.tokens_out,
      r.cost_usd,
      r.summary,
      JSON.stringify(r.registry_candidates),
      JSON.stringify(r.skipped),
      r.error,
      r.error_kind
    );
  return toReview(row as unknown as ReviewRow);
}

export function latestFeedbackReview(db: LensDb): FeedbackReview | null {
  const row = db.conn.prepare('SELECT * FROM ai_feedback_reviews ORDER BY id DESC LIMIT 1').get() as
    | ReviewRow
    | undefined;
  return row ? toReview(row) : null;
}
