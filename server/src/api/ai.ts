import { Router } from 'express';
import { z } from 'zod';
import type { createAiRunner } from '../ai/runner.js';
import type { AiProvider } from '../config.js';
import { getAnalysisRequest, totalAiCost } from '../db/analysisRequestsStore.js';
import type { LensDb } from '../db/lensDb.js';

const RunBody = z.strictObject({ request_id: z.number().int().positive().optional() });
const FeedbackBody = z.strictObject({});

// null when no AI provider is configured.
export type Ai = {
  runner: ReturnType<typeof createAiRunner>;
  model: string;
  provider: AiProvider;
} | null;

export function createAiRouter(lensDb: LensDb, ai: Ai): Router {
  const router = Router();

  router.get('/ai/run', (_req, res) => {
    res.json({
      ai_enabled: ai !== null,
      provider: ai?.provider ?? null,
      model: ai?.model ?? null,
      run: ai?.runner.status() ?? null,
      total_cost_usd: totalAiCost(lensDb),
    });
  });

  router.post('/ai/run', (req, res) => {
    if (!ai) {
      res.status(404).json({ error: 'AI analysis is not configured' });
      return;
    }
    const parsed = RunBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'body must be {} or { "request_id": number }' });
      return;
    }
    const requestId = parsed.data.request_id;
    if (requestId !== undefined) {
      const request = getAnalysisRequest(lensDb, requestId);
      if (!request) {
        res.status(404).json({ error: 'analysis request not found' });
        return;
      }
      if (request.status !== 'pending') {
        res.status(409).json({ error: 'request is not pending' });
        return;
      }
    }
    const started = ai.runner.start({ requestId });
    if (started === 'busy') {
      res.status(409).json({ error: 'a run is already in progress' });
      return;
    }
    res.status(202).json(started);
  });

  // Reviews the oldest unreviewed operator decisions, under the same lock.
  router.post('/ai/feedback-review', (req, res) => {
    if (!ai) {
      res.status(404).json({ error: 'AI analysis is not configured' });
      return;
    }
    if (!FeedbackBody.safeParse(req.body).success) {
      res.status(400).json({ error: 'body must be {}' });
      return;
    }
    const started = ai.runner.startFeedback();
    if (started === 'busy') {
      res.status(409).json({ error: 'a run is already in progress' });
      return;
    }
    if (started === 'nothing') {
      res.status(422).json({ error: 'no feedback to review' });
      return;
    }
    res.status(202).json(started);
  });

  return router;
}
