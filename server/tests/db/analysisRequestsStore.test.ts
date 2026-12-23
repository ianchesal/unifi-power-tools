import { describe, expect, it } from 'vitest';
import { applyTrigger } from '../../src/analysis/findings.js';
import type { Finding } from '../../src/analysis/findings.js';
import {
  addAttemptUsage,
  cancelPendingRequests,
  getAnalysisRequest,
  createAnalysisRequest,
  createAnsweredRuleAnalysis,
  getAnalysisRequestsForFinding,
  getPendingAnalysisRequests,
  getPendingRequestForFinding,
  getPendingRequestOrThrow,
  getQueueStats,
  latestAnsweredAnalyses,
  recordAiVerdict,
  recordAttemptFailure,
  RequestNotPendingError,
  totalAiCost,
  updateRequestContext,
} from '../../src/db/analysisRequestsStore.js';
import type { AiVerdictFields } from '../../src/db/analysisRequestsStore.js';
import { upsertFinding } from '../../src/db/findingsStore.js';
import { openLensDb } from '../../src/db/lensDb.js';

const fields: AiVerdictFields = {
  verdict: 'close',
  risk_level: 'low',
  summary: 'benign',
  reasoning: 'looks benign',
};

function mk(db: ReturnType<typeof openLensDb>, key: string, patch: Partial<Finding> = {}): number {
  const base = applyTrigger(null, 'internal_source', 't0', 'source_ip', key);
  return upsertFinding(db, { ...base, ...patch }).id as number;
}

describe('analysisRequestsStore', () => {
  it('createAnalysisRequest stores empty context and the recheck flag', () => {
    const db = openLensDb(':memory:');
    const id = mk(db, '192.0.2.4');
    const r = createAnalysisRequest(db, id, 't1', { isRecheck: true });
    expect(r).toMatchObject({ context: '{}', is_recheck: 1, status: 'pending', source: 'ai' });
    expect(createAnalysisRequest(db, mk(db, '192.0.2.5'), 't1').is_recheck).toBe(0);
    expect(getPendingAnalysisRequests(db)).toHaveLength(2);
    db.close();
  });

  it('dedupes a second request while one is still pending', () => {
    const db = openLensDb(':memory:');
    const id = mk(db, '192.0.2.4');
    const first = createAnalysisRequest(db, id, 't1');
    const second = createAnalysisRequest(db, id, 't2');
    expect(second.id).toBe(first.id);
    expect(getPendingRequestForFinding(db, id)?.id).toBe(first.id);
    expect(getPendingAnalysisRequests(db)).toHaveLength(1);
    db.close();
  });

  it('allows a fresh request once the prior one is answered', () => {
    const db = openLensDb(':memory:');
    const id = mk(db, '192.0.2.4');
    const first = createAnalysisRequest(db, id, 't1');
    recordAiVerdict(db, first.id, fields, 't2');
    expect(getPendingRequestForFinding(db, id)).toBeNull();
    expect(createAnalysisRequest(db, id, 't3').id).not.toBe(first.id);
    db.close();
  });

  it('recordAiVerdict stores verdict fields, reasoning as recommendation', () => {
    const db = openLensDb(':memory:');
    const r = createAnalysisRequest(db, mk(db, '192.0.2.4'), 't1');
    const done = recordAiVerdict(
      db,
      r.id,
      { ...fields, verdict: 'attention', recommended_action: 'block it', why_now: 'spike', cited_entries: [3, 4] },
      't2'
    );
    expect(done).toMatchObject({
      status: 'answered',
      source: 'ai',
      verdict: 'attention',
      risk_level: 'low',
      summary: 'benign',
      recommendation: 'looks benign',
      recommended_action: 'block it',
      why_now: 'spike',
      cited_entries: '[3,4]',
      answered_at: 't2',
    });
    const plain = recordAiVerdict(db, createAnalysisRequest(db, mk(db, '192.0.2.5'), 't1').id, fields, 't2');
    expect(plain).toMatchObject({ recommended_action: null, why_now: null, cited_entries: null });
    db.close();
  });

  it('throws recording to an already-answered or missing request', () => {
    const db = openLensDb(':memory:');
    const r = createAnalysisRequest(db, mk(db, '192.0.2.4'), 't1');
    recordAiVerdict(db, r.id, fields, 't2');
    expect(() => recordAiVerdict(db, r.id, fields, 't3')).toThrow(/already answered/);
    expect(() => recordAiVerdict(db, 999, fields, 't3')).toThrow('Analysis request 999 not found');
    db.close();
  });

  it('cancelPendingRequests cancels only the pending row and returns it', () => {
    const db = openLensDb(':memory:');
    const id = mk(db, '192.0.2.4');
    const answered = createAnalysisRequest(db, id, 't1');
    recordAiVerdict(db, answered.id, fields, 't2');
    const pending = createAnalysisRequest(db, id, 't3');
    const other = createAnalysisRequest(db, mk(db, '192.0.2.5'), 't3');

    const cancelled = cancelPendingRequests(db, id);
    expect(cancelled.map((r) => r.id)).toEqual([pending.id]);
    expect(cancelled[0].status).toBe('cancelled');
    const rows = getAnalysisRequestsForFinding(db, id);
    expect(rows.map((r) => r.status)).toEqual(['answered', 'cancelled']);
    expect(getPendingAnalysisRequests(db).map((r) => r.id)).toEqual([other.id]);
    expect(cancelPendingRequests(db, id)).toEqual([]);
    db.close();
  });

  it('recordAiVerdict refuses a cancelled request with a skip message', () => {
    const db = openLensDb(':memory:');
    const id = mk(db, '192.0.2.4');
    const r = createAnalysisRequest(db, id, 't1');
    cancelPendingRequests(db, id);
    expect(() => recordAiVerdict(db, r.id, fields, 't2')).toThrow(/cancelled.*skip it/);
    db.close();
  });

  it('updateRequestContext only updates while pending', () => {
    const db = openLensDb(':memory:');
    const r = createAnalysisRequest(db, mk(db, '192.0.2.4'), 't1');
    updateRequestContext(db, r.id, { a: 1 });
    expect(getPendingRequestForFinding(db, r.finding_id)?.context).toBe('{"a":1}');
    recordAiVerdict(db, r.id, fields, 't2');
    updateRequestContext(db, r.id, { a: 2 });
    expect(getAnalysisRequestsForFinding(db, r.finding_id)[0].context).toBe('{"a":1}');
    db.close();
  });

  it('getPendingAnalysisRequests orders by severity then age and honours limit', () => {
    const db = openLensDb(':memory:');
    const low = mk(db, '192.0.2.1', { severity_score: 1 });
    const highOld = mk(db, '192.0.2.2', { severity_score: 5 });
    const highNew = mk(db, '192.0.2.3', { severity_score: 5 });
    createAnalysisRequest(db, low, 't1');
    createAnalysisRequest(db, highNew, 't3');
    createAnalysisRequest(db, highOld, 't2');
    const rows = getPendingAnalysisRequests(db);
    expect(rows.map((r) => r.finding_id)).toEqual([highOld, highNew, low]);
    expect(rows[0]).toMatchObject({ entity_type: 'source_ip', entity_key: '192.0.2.2', severity_score: 5 });
    expect(getPendingAnalysisRequests(db, { limit: 2 })).toHaveLength(2);
    db.close();
  });

  it('getQueueStats ignores rule-sourced answers for last_answered_at', () => {
    const db = openLensDb(':memory:');
    expect(getQueueStats(db)).toEqual({ count: 0, oldest_created_at: null, last_answered_at: null });
    const id = mk(db, '192.0.2.4');
    createAnsweredRuleAnalysis(db, id, {}, 'rule says', 'low', 't9');
    createAnalysisRequest(db, mk(db, '192.0.2.5'), 't4');
    createAnalysisRequest(db, mk(db, '192.0.2.6'), 't3');
    expect(getQueueStats(db)).toEqual({ count: 2, oldest_created_at: 't3', last_answered_at: null });
    const r = createAnalysisRequest(db, id, 't5');
    recordAiVerdict(db, r.id, fields, 't6');
    expect(getQueueStats(db).last_answered_at).toBe('t6');
    db.close();
  });

  it('latestAnsweredAnalyses returns the most recent answered row per finding', () => {
    const db = openLensDb(':memory:');
    const a = mk(db, '192.0.2.4');
    const b = mk(db, '192.0.2.5');
    const c = mk(db, '192.0.2.6');
    const a1 = createAnalysisRequest(db, a, 't1');
    recordAiVerdict(db, a1.id, fields, 't2');
    const a2 = createAnalysisRequest(db, a, 't3');
    recordAiVerdict(db, a2.id, { ...fields, summary: 'newer' }, 't4');
    createAnalysisRequest(db, a, 't5');
    createAnsweredRuleAnalysis(db, b, {}, 'rule', 'low', 't1');
    createAnalysisRequest(db, c, 't1');
    // Same answered_at as b's rule row: the higher id wins the tie.
    createAnsweredRuleAnalysis(db, b, {}, 'rule again', 'low', 't1');
    const m = latestAnsweredAnalyses(db, [a, b, c]);
    expect(m.get(a)?.summary).toBe('newer');
    expect(m.get(b)?.source).toBe('rule');
    expect(m.get(b)?.recommendation).toBe('rule again');
    expect(m.has(c)).toBe(false);
    expect(m.get(a)).not.toHaveProperty('context');
    expect(m.get(b)).not.toHaveProperty('context');
    expect(latestAnsweredAnalyses(db, []).size).toBe(0);
    db.close();
  });

  it('createAnsweredRuleAnalysis inserts an already-answered, rule-sourced close verdict', () => {
    const db = openLensDb(':memory:');
    const finding = upsertFinding(db, applyTrigger(null, 'internal_source', 't0', 'source_ip', '192.0.2.4'));
    const request = createAnsweredRuleAnalysis(
      db,
      finding.id as number,
      { finding },
      'auto-dismissed: routine blocklist scan',
      'low',
      't1'
    );
    expect(request).toMatchObject({
      status: 'answered',
      source: 'rule',
      recommendation: 'auto-dismissed: routine blocklist scan',
      summary: 'auto-dismissed: routine blocklist scan',
      verdict: 'close',
      risk_level: 'low',
      answered_at: 't1',
    });
    db.close();
  });

  it('getPendingRequestOrThrow throws RequestNotPendingError for answered and cancelled', () => {
    const db = openLensDb(':memory:');
    const answered = createAnalysisRequest(db, mk(db, '192.0.2.4'), 't1');
    recordAiVerdict(db, answered.id, fields, 't2');
    const b = mk(db, '192.0.2.5');
    const cancelled = createAnalysisRequest(db, b, 't1');
    cancelPendingRequests(db, b);

    const thrownBy = (id: number): unknown => {
      try {
        getPendingRequestOrThrow(db, id);
      } catch (e) {
        return e;
      }
      throw new Error('did not throw');
    };
    for (const [id, status] of [
      [answered.id, 'answered'],
      [cancelled.id, 'cancelled'],
    ] as const) {
      const err = thrownBy(id);
      expect(err).toBeInstanceOf(RequestNotPendingError);
      expect((err as RequestNotPendingError).status).toBe(status);
    }
    const missing = thrownBy(999);
    expect(missing).toBeInstanceOf(Error);
    expect(missing).not.toBeInstanceOf(RequestNotPendingError);
    db.close();
  });

  it('recordAttemptFailure keeps a rejection sticky', () => {
    const db = openLensDb(':memory:');
    const r = createAnalysisRequest(db, mk(db, '192.0.2.4'), 't0');
    recordAttemptFailure(db, r.id, { at: 'T1', by: 'a', error: 'guardrail', kind: 'rejected' });
    recordAttemptFailure(db, r.id, { at: 'T2', by: 'b', error: 'timeout', kind: 'transient' });
    expect(getAnalysisRequest(db, r.id)).toMatchObject({
      last_attempt_at: 'T2',
      last_attempt_by: 'b',
      last_error: 'guardrail',
      last_error_kind: 'rejected',
      rejected_at: 'T1',
    });
    recordAttemptFailure(db, r.id, { at: 'T3', by: 'c', error: 'again', kind: 'rejected' });
    expect(getAnalysisRequest(db, r.id)).toMatchObject({ last_error: 'again', rejected_at: 'T3' });
    db.close();
  });

  it('recordAttemptFailure overwrites non-rejections', () => {
    const db = openLensDb(':memory:');
    const r = createAnalysisRequest(db, mk(db, '192.0.2.4'), 't0');
    recordAttemptFailure(db, r.id, { at: 'T1', by: 'a', error: 'timeout', kind: 'transient' });
    recordAttemptFailure(db, r.id, { at: 'T2', by: 'a', error: 'bad json', kind: 'invalid_output' });
    expect(getAnalysisRequest(db, r.id)).toMatchObject({
      last_error: 'bad json',
      last_error_kind: 'invalid_output',
      rejected_at: null,
    });
    db.close();
  });

  it('recordAttemptFailure ignores non-pending rows', () => {
    const db = openLensDb(':memory:');
    const r = createAnalysisRequest(db, mk(db, '192.0.2.4'), 't0');
    recordAiVerdict(db, r.id, fields, 't1');
    recordAttemptFailure(db, r.id, { at: 'T2', by: 'a', error: 'late', kind: 'rejected' });
    expect(getAnalysisRequest(db, r.id)).toMatchObject({
      last_attempt_at: null,
      last_error: null,
      rejected_at: null,
    });
    db.close();
  });

  it('addAttemptUsage accumulates across attempts and on answered rows', () => {
    const db = openLensDb(':memory:');
    const r = createAnalysisRequest(db, mk(db, '192.0.2.4'), 't0');
    const usage = { tokens_in: 10, tokens_cached: 2, tokens_out: 5, cost_usd: 0.001 };
    addAttemptUsage(db, r.id, usage);
    recordAiVerdict(db, r.id, fields, 't1');
    addAttemptUsage(db, r.id, usage);
    const row = getAnalysisRequest(db, r.id);
    expect(row).toMatchObject({ tokens_in: 20, tokens_cached: 4, tokens_out: 10 });
    expect(row?.cost_usd).toBeCloseTo(0.002);
    db.close();
  });

  it('totalAiCost sums cost_usd', () => {
    const db = openLensDb(':memory:');
    expect(totalAiCost(db)).toBe(0);
    const zero = { tokens_in: 0, tokens_cached: 0, tokens_out: 0 };
    addAttemptUsage(db, createAnalysisRequest(db, mk(db, '192.0.2.4'), 't0').id, { ...zero, cost_usd: 0.25 });
    addAttemptUsage(db, createAnalysisRequest(db, mk(db, '192.0.2.5'), 't0').id, { ...zero, cost_usd: 0.5 });
    createAnalysisRequest(db, mk(db, '192.0.2.6'), 't0');
    expect(totalAiCost(db)).toBeCloseTo(0.75);
    db.close();
  });

  it('latestAnsweredAnalyses returns analyzed_by and cost_usd', () => {
    const db = openLensDb(':memory:');
    const id = mk(db, '192.0.2.4');
    const r = createAnalysisRequest(db, id, 't1');
    addAttemptUsage(db, r.id, { tokens_in: 1, tokens_cached: 0, tokens_out: 1, cost_usd: 0.01 });
    recordAiVerdict(db, r.id, { ...fields, analyzed_by: 'openrouter:vendor/model' }, 't2');
    expect(latestAnsweredAnalyses(db, [id]).get(id)).toMatchObject({
      analyzed_by: 'openrouter:vendor/model',
      cost_usd: 0.01,
      tokens_in: 1,
      last_error: null,
      rejected_at: null,
    });
    db.close();
  });
});
