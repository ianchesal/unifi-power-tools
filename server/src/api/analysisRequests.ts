import { Router } from 'express';
import { undecidedRequests } from '../ai/runner.js';
import {
  getAnalysisRequestsForFinding,
  getPendingAnalysisRequests,
  getQueueStats,
} from '../db/analysisRequestsStore.js';
import type { EventsDb } from '../db/eventsDb.js';
import type { LensDb } from '../db/lensDb.js';

// `context` is the MCP handoff bundle; the dashboard never needs it.
function stripContext<T extends { context?: unknown }>(row: T): Omit<T, 'context'> {
  const { context: _context, ...rest } = row;
  return rest;
}

// Analysis requests are queued by the pipeline and their context is built when
// they are analyzed (see mcp/context.ts), so this router is read-only.
export function createAnalysisRequestsRouter(lensDb: LensDb, eventsDb: EventsDb): Router {
  const router = Router();

  router.get('/analysis-requests', (req, res) => {
    const findingId = req.query.findingId ? Number(req.query.findingId) : undefined;
    if (findingId !== undefined) {
      res.json(getAnalysisRequestsForFinding(lensDb, findingId).map(stripContext));
      return;
    }
    res.json(getPendingAnalysisRequests(lensDb).map(stripContext));
  });

  router.get('/queue', (_req, res) => {
    // Reported with AI off too: a rejection outlives the key that caused it.
    const undecided = undecidedRequests(lensDb, eventsDb).map((r) => ({
      request_id: r.id,
      finding_id: r.finding_id,
      entity_type: r.entity_type,
      entity_key: r.entity_key,
      last_error: r.last_error,
      rejected_at: r.rejected_at,
    }));
    res.json({ ...getQueueStats(lensDb), undecided });
  });

  return router;
}
