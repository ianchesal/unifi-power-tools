import { describe, expect, it } from 'vitest';
import { addAttemptUsage, totalAiCost } from '../../src/db/analysisRequestsStore.js';
import {
  type FeedbackReview,
  insertFeedbackReview,
  latestFeedbackReview,
} from '../../src/db/feedbackReviewsStore.js';
import { openLensDb } from '../../src/db/lensDb.js';

const review = (over: Partial<Omit<FeedbackReview, 'id'>> = {}): Omit<FeedbackReview, 'id'> => ({
  started_at: '2026-01-01T00:00:00.000Z',
  finished_at: '2026-01-01T00:00:05.000Z',
  model: 'vendor/model',
  rows_sent: 20,
  proposals_created: 1,
  proposals_skipped: 1,
  tokens_in: 100,
  tokens_cached: 40,
  tokens_out: 30,
  cost_usd: 0.003,
  summary: 'one habit worth recording',
  registry_candidates: [{ host: '192.0.2.10', port: null, service: 'backup', why: 'nightly' }],
  skipped: [
    {
      op: 'edit',
      entry_id: 9,
      title: 't',
      body: 'b',
      rationale: 'r',
      reason: 'unknown entry',
    },
  ],
  error: null,
  error_kind: null,
  ...over,
});

describe('feedbackReviewsStore', () => {
  it('round-trips a review, JSON fields included', () => {
    const db = openLensDb(':memory:');
    const stored = insertFeedbackReview(db, review());
    expect(stored).toEqual({ id: stored.id, ...review() });
    expect(latestFeedbackReview(db)).toEqual(stored);
    db.close();
  });

  it('returns the newest review, or null when there is none', () => {
    const db = openLensDb(':memory:');
    expect(latestFeedbackReview(db)).toBeNull();
    insertFeedbackReview(db, review());
    const second = insertFeedbackReview(db, review({ error: 'boom', error_kind: 'account' }));
    expect(latestFeedbackReview(db)).toEqual(second);
    db.close();
  });

  it('counts review cost in the total AI cost', () => {
    const db = openLensDb(':memory:');
    db.conn.exec(
      `INSERT INTO findings (entity_type, entity_key, first_seen, last_seen, triggers, severity_score, status)
         VALUES ('source_ip', '192.0.2.4', 'a', 'a', '[]', 0, 'triaging');
       INSERT INTO analysis_requests (finding_id, status, context, created_at)
         VALUES (1, 'pending', '{}', 'a');`
    );
    addAttemptUsage(db, 1, { tokens_in: 1, tokens_cached: 0, tokens_out: 1, cost_usd: 0.002 });
    insertFeedbackReview(db, review({ cost_usd: 0.003 }));
    expect(totalAiCost(db)).toBeCloseTo(0.005);
    db.close();
  });
});
