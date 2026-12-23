import type { AnalysisRequest, Finding } from '@/types';

export function makeAnalysis(over: Partial<AnalysisRequest> = {}): AnalysisRequest {
  return {
    id: 1,
    finding_id: 1,
    status: 'answered',
    recommendation: 'full reasoning',
    risk_level: 'medium',
    source: 'ai',
    created_at: '2026-11-27T10:00:00Z',
    answered_at: '2026-11-27T11:00:00Z',
    verdict: 'attention',
    summary: 'Outbound scan from a LAN host',
    recommended_action: 'Check the host',
    why_now: null,
    cited_entries: null,
    is_recheck: 0,
    analyzed_by: null,
    tokens_in: null,
    tokens_cached: null,
    tokens_out: null,
    cost_usd: null,
    last_attempt_at: null,
    last_attempt_by: null,
    last_error: null,
    last_error_kind: null,
    rejected_at: null,
    ...over,
  };
}

export function makeFinding(over: Partial<Finding> = {}): Finding {
  return {
    id: 1,
    entity_type: 'source_ip',
    entity_key: '192.0.2.10',
    first_seen: '2026-11-27T09:00:00Z',
    last_seen: '2026-11-27T09:30:00Z',
    triggers: [],
    severity_score: 50,
    status: 'attention',
    closed_by: null,
    closed_reason: null,
    closed_at: null,
    last_activity_at: '2026-11-27T09:30:00Z',
    last_triaged_at: '2026-11-27T11:00:00Z',
    reopen_count: 0,
    latest_analysis: makeAnalysis(),
    latest_reopen_note: null,
    ...over,
  };
}
