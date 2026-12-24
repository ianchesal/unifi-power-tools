export type EntityType = 'signature' | 'source_ip' | 'client';
export type FindingStatus = 'triaging' | 'attention' | 'closed';
export type ClosedBy = 'rule' | 'ai' | 'human' | 'system';

export interface Trigger {
  type: 'anomaly' | 'repeat_offender' | 'new_signature' | 'new_source_ip' | 'new_client' | 'internal_source';
  first_seen: string;
  last_seen: string;
  active: boolean;
}

// Mirrors the server's AnalysisRequestRow minus the `context` bundle, which
// the API never sends to the dashboard.
export interface AnalysisRequest {
  id: number;
  finding_id: number;
  status: 'pending' | 'answered' | 'cancelled';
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
  // 'claude_code', 'openrouter:<slug>' or 'litellm:<model>'; null on verdicts from before this was recorded.
  analyzed_by: string | null;
  // AI provider usage, summed over every attempt on this request.
  tokens_in: number | null;
  tokens_cached: number | null;
  tokens_out: number | null;
  cost_usd: number | null;
  // The last failed server-side attempt.
  last_attempt_at: string | null;
  last_attempt_by: string | null;
  last_error: string | null;
  last_error_kind: 'rejected' | 'invalid_output' | 'transient' | 'account' | null;
  rejected_at: string | null;
}

export interface Finding {
  id: number;
  entity_type: EntityType;
  entity_key: string;
  // Client findings only: latest known client name for the MAC (null if unknown).
  display_name?: string | null;
  first_seen: string;
  last_seen: string;
  triggers: Trigger[];
  severity_score: number;
  status: FindingStatus;
  closed_by: ClosedBy | null;
  closed_reason: string | null;
  closed_at: string | null;
  last_activity_at: string;
  last_triaged_at: string | null;
  reopen_count: number;
  latest_analysis: AnalysisRequest | null;
  // Note of the most recent "This was wrong" reopen, or null if never reopened.
  latest_reopen_note: string | null;
}

export type HistoryKind =
  | 'created'
  | 'trigger_added'
  | 'rule_closed'
  | 'queued'
  | 'ai_closed'
  | 'ai_attention'
  | 'human_closed_handled'
  | 'human_closed_not_concern'
  | 'human_reopened'
  | 'human_reanalyze'
  | 'recheck_rule_still_closed'
  | 'recheck_queued'
  | 'request_cancelled';

export interface HistoryEntry {
  id: number;
  finding_id: number;
  at: string;
  kind: HistoryKind;
  actor: ClosedBy;
  summary: string;
  note: string | null;
  analysis_request_id: number | null;
  feedback_considered_at: string | null;
}

export interface QueueStats {
  count: number;
  oldest_created_at: string | null;
  last_answered_at: string | null;
  // Pending requests a queue run skips: rejected, with no events since.
  undecided: UndecidedRequest[];
}

export interface UndecidedRequest {
  request_id: number;
  finding_id: number;
  entity_type: EntityType;
  entity_key: string;
  last_error: string | null;
  rejected_at: string | null;
}

export interface FindingsSummary {
  attention: number;
  triaging: number;
  closed_last_7d: Record<ClosedBy, number>;
  last_event_at: string | null;
}

export interface Measurement {
  key: 'events' | 'unblocked' | 'top_counterpart' | 'counterparts' | 'destinations' | 'ports';
  subject: string | null;
  value: number;
  usual: { min: number; max: number } | null;
  flag: 'high' | 'above' | 'usual' | 'below' | null;
}

export interface NamedCount {
  value: string;
  count: number;
  name: string | null;
}

export interface ActivitySummary {
  total: number;
  by_action: Record<string, number>;
}

// GET /api/findings/:id/evidence: the measurements behind a verdict.
export interface Evidence {
  at: 'verdict' | 'now';
  // Null when no events are left to measure.
  window: { since: string; until: string } | null;
  history_days: number;
  measurements: Measurement[];
  top: { counterparts: NamedCount[]; destinations: NamedCount[]; ports: { value: number; count: number }[] };
  since_verdict: { since: string; total: number; unblocked: number; top_counterparts: NamedCount[] } | null;
  recheck: { before: ActivitySummary; after: ActivitySummary } | null;
  known_client: { name: string; network: string } | null;
}

// A pending row from GET /api/analysis-requests (joined with its finding).
export interface PendingAnalysis extends AnalysisRequest {
  entity_type: EntityType;
  entity_key: string;
  severity_score: number;
}

export type ProposalOp = 'add' | 'edit' | 'retire';
export type ProposedBy = 'ai' | 'human' | 'default';

export interface PlaybookEntry {
  id: number;
  title: string;
  body: string;
  status: 'active' | 'retired';
  created_at: string;
  updated_at: string;
  source_proposal_id: number | null;
  default_key: string | null;
  // Still shipped default text. Meaningful on active entries only.
  is_default: boolean;
}

// A host in the read-only homelab services registry (HOMELAB_SERVICES_PATH).
export interface HomelabHost {
  label: string;
  notes?: string[];
  services?: { port: number; name: string; description?: string }[];
  wanExposed?: boolean;
}

// The latest AI review of the operator's feedback (ai_feedback_reviews).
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
  // Registry facts the operator adds to the services file by hand.
  registry_candidates: { host: string; port: number | null; service: string; why: string }[];
  skipped: { op: ProposalOp; entry_id: number | null; title: string; body: string; rationale: string; reason: string }[];
  error: string | null;
  error_kind: string | null;
}

export interface Playbook {
  // Active entries first, then retired.
  entries: PlaybookEntry[];
  registry: Record<string, HomelabHost>;
  // Human close/reopen history rows no review has considered yet.
  unreviewed_feedback: number;
  last_feedback_review: FeedbackReview | null;
}

export interface EvidenceFinding {
  id: number;
  entity_type: EntityType;
  entity_key: string;
  status: FindingStatus;
}

export interface PlaybookProposal {
  id: number;
  op: ProposalOp;
  entry_id: number | null;
  title: string;
  body: string;
  rationale: string;
  evidence: { finding_ids: number[]; history_ids: number[] };
  status: 'pending' | 'accepted' | 'rejected';
  proposed_by: ProposedBy;
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
  evidence_findings: EvidenceFinding[];
  // Cited findings that no longer exist (not in evidence_findings).
  missing_evidence_count: number;
  // The entry an edit or retire acts on, as it is now; null for an add.
  current: { title: string; body: string; status: PlaybookEntry['status'] } | null;
  // openrouter:<model> or litellm:<model> for a proposal filed by a feedback review, else null.
  proposed_via: string | null;
}

// GET /api/ai/run: server-side AI analysis, off without an AI provider.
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

export type AiProvider = 'openrouter' | 'litellm';

export interface AiRunInfo {
  ai_enabled: boolean;
  provider: AiProvider | null;
  model: string | null;
  run: RunStatus | null;
  total_cost_usd: number;
}
