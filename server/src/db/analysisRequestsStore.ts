import type { LensDb } from './lensDb.js';

export interface AnalysisRequestRow {
  id: number;
  finding_id: number;
  status: 'pending' | 'answered' | 'cancelled';
  context: string;
  recommendation: string | null;
  risk_level: string | null;
  source: 'ai' | 'rule';
  created_at: string;
  answered_at: string | null;
  verdict: 'close' | 'attention' | null;
  summary: string | null;
  recommended_action: string | null;
  why_now: string | null;
  cited_entries: string | null; // JSON number[]
  is_recheck: number; // 0 | 1
  analyzed_by: string | null;
  tokens_in: number | null;
  tokens_cached: number | null;
  tokens_out: number | null;
  cost_usd: number | null;
  last_attempt_at: string | null;
  last_attempt_by: string | null;
  last_error: string | null;
  last_error_kind: AttemptErrorKind | null;
  rejected_at: string | null;
}

export type AttemptErrorKind = 'rejected' | 'invalid_output' | 'transient' | 'account';

export function getPendingRequestForFinding(
  db: LensDb,
  findingId: number
): AnalysisRequestRow | null {
  const row = db.conn
    .prepare("SELECT * FROM analysis_requests WHERE finding_id = ? AND status = 'pending'")
    .get(findingId) as AnalysisRequestRow | undefined;
  return row ?? null;
}

// Context is built lazily when the request is fetched (see updateRequestContext),
// so creation stores an empty bundle.
export function createAnalysisRequest(
  db: LensDb,
  findingId: number,
  nowIso: string,
  opts: { isRecheck?: boolean } = {}
): AnalysisRequestRow {
  const existingPending = getPendingRequestForFinding(db, findingId);
  if (existingPending) return existingPending;

  const result = db.conn
    .prepare(
      `INSERT INTO analysis_requests (finding_id, status, context, created_at, is_recheck)
       VALUES (?, 'pending', '{}', ?, ?)`
    )
    .run(findingId, nowIso, opts.isRecheck ? 1 : 0);
  return getAnalysisRequest(db, Number(result.lastInsertRowid)) as AnalysisRequestRow;
}

export function getAnalysisRequest(db: LensDb, id: number): AnalysisRequestRow | null {
  const row = db.conn.prepare('SELECT * FROM analysis_requests WHERE id = ?').get(id) as
    | AnalysisRequestRow
    | undefined;
  return row ?? null;
}

export type PendingAnalysisRow = AnalysisRequestRow & {
  entity_type: string;
  entity_key: string;
  severity_score: number;
};

export function getPendingAnalysisRequests(
  db: LensDb,
  opts: { limit?: number } = {}
): PendingAnalysisRow[] {
  const limit = opts.limit !== undefined ? ' LIMIT ?' : '';
  return db.conn
    .prepare(
      `SELECT r.*, f.entity_type, f.entity_key, f.severity_score
       FROM analysis_requests r JOIN findings f ON f.id = r.finding_id
       WHERE r.status = 'pending'
       ORDER BY f.severity_score DESC, r.created_at ASC, r.id ASC${limit}`
    )
    .all(...(opts.limit !== undefined ? [opts.limit] : [])) as unknown as PendingAnalysisRow[];
}

export function getAnalysisRequestsForFinding(db: LensDb, findingId: number): AnalysisRequestRow[] {
  return db.conn
    .prepare('SELECT * FROM analysis_requests WHERE finding_id = ? ORDER BY created_at ASC')
    .all(findingId) as unknown as AnalysisRequestRow[];
}

export function cancelPendingRequests(db: LensDb, findingId: number): AnalysisRequestRow[] {
  return db.conn
    .prepare(
      "UPDATE analysis_requests SET status = 'cancelled' WHERE finding_id = ? AND status = 'pending' RETURNING *"
    )
    .all(findingId) as unknown as AnalysisRequestRow[];
}

export function updateRequestContext(db: LensDb, id: number, context: object): void {
  db.conn
    .prepare("UPDATE analysis_requests SET context = ? WHERE id = ? AND status = 'pending'")
    .run(JSON.stringify(context), id);
}

export interface AiVerdictFields {
  verdict: 'close' | 'attention';
  risk_level: string;
  summary: string;
  reasoning: string;
  recommended_action?: string | null;
  why_now?: string | null;
  cited_entries?: number[];
  analyzed_by?: string;
}

export class RequestNotPendingError extends Error {
  constructor(
    message: string,
    readonly status: 'answered' | 'cancelled'
  ) {
    super(message);
    this.name = 'RequestNotPendingError';
  }
}

// Throws the caller-facing message for a request that can't take a verdict.
export function getPendingRequestOrThrow(db: LensDb, id: number): AnalysisRequestRow {
  const existing = getAnalysisRequest(db, id);
  if (!existing) throw new Error(`Analysis request ${id} not found`);
  if (existing.status === 'answered') {
    throw new RequestNotPendingError(`Analysis request ${id} was already answered`, 'answered');
  }
  if (existing.status === 'cancelled') {
    throw new RequestNotPendingError(
      `Analysis request ${id} was cancelled (its finding left triaging); skip it`,
      'cancelled'
    );
  }
  return existing;
}

export function recordAiVerdict(
  db: LensDb,
  id: number,
  v: AiVerdictFields,
  nowIso: string
): AnalysisRequestRow {
  getPendingRequestOrThrow(db, id);
  db.conn
    .prepare(
      `UPDATE analysis_requests SET status = 'answered', verdict = ?, risk_level = ?, summary = ?,
         recommendation = ?, recommended_action = ?, why_now = ?, cited_entries = ?, analyzed_by = ?,
         answered_at = ?
       WHERE id = ?`
    )
    .run(
      v.verdict,
      v.risk_level,
      v.summary,
      v.reasoning,
      v.recommended_action ?? null,
      v.why_now ?? null,
      v.cited_entries ? JSON.stringify(v.cited_entries) : null,
      v.analyzed_by ?? null,
      nowIso,
      id
    );
  return getAnalysisRequest(db, id) as AnalysisRequestRow;
}

// Notes a failed attempt on a pending request. A rejection is sticky: a later
// failure of another kind moves last_attempt_* but keeps the rejection.
// rejectedAt (default `at`) is when the evidence the rejected verdict saw was
// gathered: an event after it re-admits the request to queue runs.
export function recordAttemptFailure(
  db: LensDb,
  id: number,
  f: { at: string; by: string; error: string; kind: AttemptErrorKind; rejectedAt?: string }
): void {
  // SET expressions all see the row as it was before this update.
  db.conn
    .prepare(
      `UPDATE analysis_requests SET
         last_attempt_at = $at,
         last_attempt_by = $by,
         last_error = CASE WHEN last_error_kind IS 'rejected' AND $kind <> 'rejected'
           THEN last_error ELSE $error END,
         last_error_kind = CASE WHEN last_error_kind IS 'rejected' THEN 'rejected' ELSE $kind END,
         rejected_at = CASE WHEN $kind = 'rejected' THEN $rejectedAt ELSE rejected_at END
       WHERE id = $id AND status = 'pending'`
    )
    .run({
      $id: id,
      $at: f.at,
      $by: f.by,
      $error: f.error,
      $kind: f.kind,
      $rejectedAt: f.rejectedAt ?? f.at,
    });
}

// Usage is billed whatever became of the request, so this ignores its status.
export function addAttemptUsage(
  db: LensDb,
  id: number,
  u: { tokens_in: number; tokens_cached: number; tokens_out: number; cost_usd: number }
): void {
  db.conn
    .prepare(
      `UPDATE analysis_requests SET
         tokens_in = COALESCE(tokens_in, 0) + ?,
         tokens_cached = COALESCE(tokens_cached, 0) + ?,
         tokens_out = COALESCE(tokens_out, 0) + ?,
         cost_usd = COALESCE(cost_usd, 0) + ?
       WHERE id = ?`
    )
    .run(u.tokens_in, u.tokens_cached, u.tokens_out, u.cost_usd, id);
}

export function totalAiCost(db: LensDb): number {
  const row = db.conn
    .prepare(
      `SELECT (SELECT COALESCE(SUM(cost_usd), 0) FROM analysis_requests)
         + (SELECT COALESCE(SUM(cost_usd), 0) FROM ai_feedback_reviews) AS total`
    )
    .get() as { total: number };
  return row.total;
}

export function createAnsweredRuleAnalysis(
  db: LensDb,
  findingId: number,
  context: object,
  recommendation: string,
  riskLevel: string,
  now: string
): AnalysisRequestRow {
  const result = db.conn
    .prepare(
      `INSERT INTO analysis_requests (finding_id, status, context, recommendation, summary, verdict, risk_level, source, created_at, answered_at)
       VALUES (?, 'answered', ?, ?, ?, 'close', ?, 'rule', ?, ?)`
    )
    .run(findingId, JSON.stringify(context), recommendation, recommendation, riskLevel, now, now);
  return getAnalysisRequest(db, Number(result.lastInsertRowid)) as AnalysisRequestRow;
}

export type AnalysisSummaryRow = Omit<AnalysisRequestRow, 'context'>;

// Every column except the bulky `context` bundle (for the MCP handoff only).
const SUMMARY_COLUMNS = `id, finding_id, status, recommendation, risk_level, source, created_at,
  answered_at, verdict, summary, recommended_action, why_now, cited_entries, is_recheck,
  analyzed_by, tokens_in, tokens_cached, tokens_out, cost_usd, last_attempt_at, last_attempt_by,
  last_error, last_error_kind, rejected_at`;

// The latest answered analysis per finding (by answered_at, then id), picked
// in SQL so a finding with many answered rechecks costs one row.
export function latestAnsweredAnalyses(
  db: LensDb,
  findingIds: number[]
): Map<number, AnalysisSummaryRow> {
  const out = new Map<number, AnalysisSummaryRow>();
  if (findingIds.length === 0) return out;
  const placeholders = findingIds.map(() => '?').join(', ');
  const rows = db.conn
    .prepare(
      `SELECT ${SUMMARY_COLUMNS} FROM (
         SELECT ${SUMMARY_COLUMNS}, ROW_NUMBER() OVER (
           PARTITION BY finding_id ORDER BY answered_at DESC, id DESC
         ) AS rn
         FROM analysis_requests
         WHERE status = 'answered' AND finding_id IN (${placeholders})
       ) WHERE rn = 1`
    )
    .all(...findingIds) as unknown as AnalysisSummaryRow[];
  for (const r of rows) out.set(r.finding_id, r);
  return out;
}

// The finding's latest AI verdict answered at or before atIso (rule rows are
// not verdicts a model wrote), or null.
export function latestAiVerdictAt(
  db: LensDb,
  findingId: number,
  atIso: string
): { summary: string | null; recommended_action: string | null } | null {
  const row = db.conn
    .prepare(
      `SELECT summary, recommended_action FROM analysis_requests
       WHERE finding_id = ? AND status = 'answered' AND source = 'ai' AND answered_at <= ?
       ORDER BY answered_at DESC, id DESC LIMIT 1`
    )
    .get(findingId, atIso) as
    | { summary: string | null; recommended_action: string | null }
    | undefined;
  return row ?? null;
}

export function getQueueStats(db: LensDb): {
  count: number;
  oldest_created_at: string | null;
  last_answered_at: string | null;
} {
  const pending = db.conn
    .prepare(
      "SELECT COUNT(*) AS count, MIN(created_at) AS oldest FROM analysis_requests WHERE status = 'pending'"
    )
    .get() as { count: number; oldest: string | null };
  const answered = db.conn
    .prepare(
      "SELECT MAX(answered_at) AS last FROM analysis_requests WHERE source = 'ai' AND status = 'answered'"
    )
    .get() as { last: string | null };
  return {
    count: pending.count,
    oldest_created_at: pending.oldest,
    last_answered_at: answered.last,
  };
}
