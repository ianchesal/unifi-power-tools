import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { applyTrigger } from '../../src/analysis/findings.js';
import { createAnalysisRequestsRouter } from '../../src/api/analysisRequests.js';
import {
  createAnalysisRequest,
  recordAiVerdict,
  recordAttemptFailure,
} from '../../src/db/analysisRequestsStore.js';
import { upsertFinding } from '../../src/db/findingsStore.js';
import { openLensDb } from '../../src/db/lensDb.js';
import { seededEventsDb } from '../helpers.js';

function appFor(lensDb: ReturnType<typeof openLensDb>, eventsDb = seededEventsDb([])) {
  const app = express();
  app.use(express.json());
  app.use('/api', createAnalysisRequestsRouter(lensDb, eventsDb));
  return app;
}

describe('analysis-requests API', () => {
  it('GET /analysis-requests lists pending requests; ?findingId= includes answered ones', async () => {
    const lensDb = openLensDb(':memory:');
    const a = upsertFinding(lensDb, applyTrigger(null, 'internal_source', 't0', 'source_ip', '192.0.2.1'));
    const b = upsertFinding(lensDb, applyTrigger(null, 'internal_source', 't0', 'source_ip', '192.0.2.2'));
    const answered = createAnalysisRequest(lensDb, a.id as number, 't1');
    recordAiVerdict(
      lensDb,
      answered.id,
      { verdict: 'attention', risk_level: 'high', summary: 's', reasoning: 'quarantine the host', recommended_action: 'isolate' },
      't2'
    );
    const pending = createAnalysisRequest(lensDb, b.id as number, 't1');
    const app = appFor(lensDb);

    const forFinding = await request(app).get(`/api/analysis-requests?findingId=${a.id}`);
    expect(forFinding.status).toBe(200);
    expect(forFinding.body).toHaveLength(1);
    expect(forFinding.body[0]).toMatchObject({
      id: answered.id,
      status: 'answered',
      recommendation: 'quarantine the host',
      risk_level: 'high',
    });

    const unfiltered = await request(app).get('/api/analysis-requests');
    expect(unfiltered.status).toBe(200);
    expect(unfiltered.body.map((r: { id: number }) => r.id)).toEqual([pending.id]);
    // The MCP context bundle never goes over REST.
    expect(forFinding.body[0]).not.toHaveProperty('context');
    expect(unfiltered.body[0]).not.toHaveProperty('context');
  });

  it('POST /findings/:id/analyze no longer exists (requests are queued by the pipeline)', async () => {
    const lensDb = openLensDb(':memory:');
    const f = upsertFinding(lensDb, applyTrigger(null, 'internal_source', 't0', 'source_ip', '192.0.2.3'));
    const res = await request(appFor(lensDb)).post(`/api/findings/${f.id}/analyze`);
    expect(res.status).toBe(404);
  });

  it('GET /queue lists undecided requests: rejected, with no events since', async () => {
    const lensDb = openLensDb(':memory:');
    const request_ = (ip: string) => {
      const f = upsertFinding(lensDb, applyTrigger(null, 'internal_source', 't0', 'source_ip', ip));
      return createAnalysisRequest(lensDb, f.id as number, 't1');
    };
    const rejected = request_('192.0.2.1');
    const failed = request_('192.0.2.2');
    const movedOn = request_('192.0.2.3');
    const fail = (id: number, kind: 'rejected' | 'transient') =>
      recordAttemptFailure(lensDb, id, {
        at: '2026-06-21T00:00:00.000Z',
        by: 'openrouter:test',
        error: 'needs an operator-backed citation',
        kind,
      });
    fail(rejected.id, 'rejected');
    fail(failed.id, 'transient');
    fail(movedOn.id, 'rejected');
    const eventsDb = seededEventsDb([
      { received_at: '2026-06-22T00:00:00.000Z', category: 'ips_alert', source_ip: '192.0.2.3' },
    ]);

    const res = await request(appFor(lensDb, eventsDb)).get('/api/queue');

    expect(res.status).toBe(200);
    expect(res.body.count).toBe(3);
    expect(res.body.undecided).toEqual([
      {
        request_id: rejected.id,
        finding_id: rejected.finding_id,
        entity_type: 'source_ip',
        entity_key: '192.0.2.1',
        last_error: 'needs an operator-backed citation',
        rejected_at: '2026-06-21T00:00:00.000Z',
      },
    ]);
  });
});
