import type { AiDeps } from '../../src/ai/analyzeRequest.js';
import type { CallOptions, Completion, OpenRouterClient } from '../../src/ai/openrouterClient.js';
import { applyTrigger } from '../../src/analysis/findings.js';
import { queueForAnalysis } from '../../src/analysis/pipeline.js';
import type { AnalysisRequestRow } from '../../src/db/analysisRequestsStore.js';
import type { EventsDb } from '../../src/db/eventsDb.js';
import { upsertFinding } from '../../src/db/findingsStore.js';
import type { LensDb } from '../../src/db/lensDb.js';
import type { Logger } from '../../src/logger.js';

// Shared fixtures for the analyzer and runner tests: a scripted OpenRouterClient
// and real in-memory databases.

export const MODEL = 'anthropic/claude-haiku-5.5';
export const FIRST_SEEN = '2026-06-20T12:00:00.000Z';

export function verdictJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    observations: 'Only blocked scans.',
    reasoning: 'Nothing got through.',
    verdict: 'close',
    risk_level: 'low',
    summary: 'Blocked internet noise',
    recommended_action: '',
    why_now: '',
    cited_entries: [],
    ...overrides,
  });
}

export const completion = (content: string, cost = 0.002): Completion => ({
  content,
  model: MODEL,
  usage: { tokens_in: 1000, tokens_cached: 400, tokens_out: 150, cost_usd: cost },
});

type Reply = (system: string, user: string) => Completion | Promise<Completion>;

// Replies are used in order; the last one repeats.
export function fakeClient(replies: Reply[]): OpenRouterClient & {
  calls: { system: string; user: string; opts?: CallOptions }[];
} {
  const calls: { system: string; user: string; opts?: CallOptions }[] = [];
  return {
    model: MODEL,
    calls,
    async complete(system, user, opts) {
      calls.push({ system, user, opts });
      const reply = replies.length > 1 ? replies.shift() : replies[0];
      if (!reply) throw new Error('no reply scripted');
      return reply(system, user);
    },
  };
}

export const silentLogger = (): Logger & { errors: unknown[][]; infos: unknown[][] } => {
  const errors: unknown[][] = [];
  const infos: unknown[][] = [];
  return {
    errors,
    infos,
    error: (...args) => {
      errors.push(args);
    },
    warn: () => {},
    info: (...args) => {
      infos.push(args);
    },
    debug: () => {},
  };
};

export function aiDeps(
  lensDb: LensDb,
  eventsDb: EventsDb,
  client: OpenRouterClient,
  overrides: Partial<AiDeps> = {}
): AiDeps {
  return {
    lensDb,
    eventsDb,
    enricher: { resolveClient: async () => null, getFirewallSummary: async () => null },
    homelabServices: {},
    client,
    trustedAdminNames: [],
    logger: silentLogger(),
    ...overrides,
  };
}

export function queuedFor(lensDb: LensDb, ip: string): AnalysisRequestRow {
  const finding = upsertFinding(
    lensDb,
    applyTrigger(null, 'new_source_ip', FIRST_SEEN, 'source_ip', ip)
  );
  return queueForAnalysis(lensDb, finding, FIRST_SEEN);
}
