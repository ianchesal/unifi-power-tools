import { describe, expect, it } from 'vitest';
import { analyzeRequest } from '../../src/ai/analyzeRequest.js';
import { eligibleRequests, undecidedRequests } from '../../src/ai/runner.js';
import { OpenRouterError } from '../../src/ai/openrouterClient.js';
import { guardrailContextFor } from '../../src/analysis/guardrailContext.js';
import { applyAiVerdict } from '../../src/analysis/pipeline.js';
import { getAnalysisRequest } from '../../src/db/analysisRequestsStore.js';
import { getFindingById } from '../../src/db/findingsStore.js';
import { openLensDb } from '../../src/db/lensDb.js';
import { humanChange } from '../../src/db/playbookStore.js';
import { seededEventsDb } from '../helpers.js';
import {
  aiDeps,
  completion,
  FIRST_SEEN,
  fakeClient,
  queuedFor,
  silentLogger,
  verdictJson,
} from './fakes.js';

const IP = '198.51.100.4';
const NOW = '2026-06-21T12:00:00.000Z';
const now = () => NOW;

function setup(events: Parameters<typeof seededEventsDb>[0] = []) {
  const lensDb = openLensDb(':memory:');
  const eventsDb = seededEventsDb(events);
  const request = queuedFor(lensDb, IP);
  return { lensDb, eventsDb, request };
}

const unblockedAlert = {
  received_at: '2026-06-20T11:00:00.000Z',
  category: 'ips_alert',
  signature: 'ET SCAN Something',
  source_ip: IP,
  action: 'allowed',
};

describe('analyzeRequest', () => {
  it('close verdict closes the finding with attribution', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([() => completion(verdictJson())]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('closed');
    const finding = getFindingById(lensDb, request.finding_id);
    expect(finding?.status).toBe('closed');
    expect(finding?.closed_by).toBe('ai');
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.analyzed_by).toBe('openrouter:anthropic/claude-haiku-5.5');
    expect(row?.cost_usd).toBeGreaterThan(0);
    expect(row?.context).not.toBe('{}');
  });

  it('attention verdict moves the finding to attention', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([
      () =>
        completion(
          verdictJson({ verdict: 'attention', recommended_action: 'Check the host in UniFi.' })
        ),
    ]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('attention');
    expect(getFindingById(lensDb, request.finding_id)?.status).toBe('attention');
  });

  it('guardrail rejection leaves pending and records rejected', async () => {
    const { lensDb, eventsDb, request } = setup([unblockedAlert]);
    const client = fakeClient([() => completion(verdictJson())]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('rejected');
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.status).toBe('pending');
    expect(row?.last_error_kind).toBe('rejected');
    expect(row?.last_attempt_by).toBe('openrouter:anthropic/claude-haiku-5.5');
    expect(row?.rejected_at).toBe(NOW);
    expect(getFindingById(lensDb, request.finding_id)?.status).toBe('triaging');
    expect(client.calls).toHaveLength(1);
  });

  it('cited id not in prompt is rejected, not dropped', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([() => completion(verdictJson({ cited_entries: [999] }))]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('rejected');
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.status).toBe('pending');
    expect(row?.last_error_kind).toBe('rejected');
    expect(row?.last_error).toContain('999');
    expect(client.calls).toHaveLength(1);
  });

  it('sends the active site entries and accepts a citation of one', async () => {
    const lensDb = openLensDb(':memory:');
    const { entry } = humanChange(
      lensDb,
      { op: 'add', title: 'Scanner', body: 'The scanner at this IP is ours.' },
      FIRST_SEEN
    );
    const eventsDb = seededEventsDb([unblockedAlert]);
    const request = queuedFor(lensDb, IP);
    const client = fakeClient([() => completion(verdictJson({ cited_entries: [entry.id] }))]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('closed');
    expect(client.calls[0].system).toContain(`[${entry.id}] Scanner`);
  });

  it('invalid output retried once then failed', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([() => completion('nope', 0.001)]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('failed');
    expect(client.calls).toHaveLength(2);
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.last_error_kind).toBe('invalid_output');
    expect(row?.cost_usd).toBeCloseTo(0.002);
    expect(row?.tokens_in).toBe(2000);
  });

  it('invalid output from the client is retried once', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([
      () => {
        throw new OpenRouterError('invalid_output', 'OpenRouter returned no choices', 200);
      },
      () => completion(verdictJson()),
    ]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('closed');
    expect(client.calls).toHaveLength(2);
  });

  it('an answer cut off at the token limit is not retried', async () => {
    const { lensDb, eventsDb, request } = setup();
    const usage = { tokens_in: 700, tokens_cached: 100, tokens_out: 2500, cost_usd: 0.003 };
    const client = fakeClient([
      () => {
        throw new OpenRouterError(
          'invalid_output',
          'OpenRouter stopped at the 2500-token output limit',
          200,
          usage,
          false
        );
      },
      () => completion(verdictJson()),
    ]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('failed');
    expect(client.calls).toHaveLength(1);
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.status).toBe('pending');
    expect(row?.last_error_kind).toBe('invalid_output');
    expect(row?.tokens_out).toBe(2500);
    expect(row?.cost_usd).toBeCloseTo(0.003);
  });

  it('a billed invalid_output from the client is added to the request', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([
      () => {
        throw new OpenRouterError('invalid_output', 'OpenRouter answered with an error', 200, {
          tokens_in: 700,
          tokens_cached: 100,
          tokens_out: 1500,
          cost_usd: 0.003,
        });
      },
      () => completion(verdictJson()),
    ]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('closed');
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.cost_usd).toBeCloseTo(0.005);
    expect(row?.tokens_in).toBe(1700);
    expect(row?.tokens_cached).toBe(500);
    expect(row?.tokens_out).toBe(1650);
  });

  it('answered during a call that then fails is skipped, with its usage kept', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([
      () => {
        applyAiVerdict(
          lensDb,
          request.id,
          { verdict: 'close', risk_level: 'low', summary: 'by Claude Code', reasoning: 'r' },
          guardrailContextFor({ lensDb, eventsDb }, request.id),
          NOW
        );
        throw new OpenRouterError('transient', 'OpenRouter returned HTTP 502: bad gateway', 502, {
          tokens_in: 10,
          tokens_cached: 0,
          tokens_out: 0,
          cost_usd: 0.0001,
        });
      },
    ]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('skipped');
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.last_error).toBeNull();
    expect(row?.cost_usd).toBeCloseTo(0.0001);
  });

  it('answered during a call whose output is unusable is skipped', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([
      () => {
        applyAiVerdict(
          lensDb,
          request.id,
          { verdict: 'close', risk_level: 'low', summary: 'by Claude Code', reasoning: 'r' },
          guardrailContextFor({ lensDb, eventsDb }, request.id),
          NOW
        );
        return completion('nope');
      },
    ]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('skipped');
    expect(client.calls).toHaveLength(1);
  });

  it('a retry that succeeds closes the finding', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([() => completion('nope'), () => completion(verdictJson())]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('closed');
    expect(getAnalysisRequest(lensDb, request.id)?.cost_usd).toBeCloseTo(0.004);
  });

  it('request answered meanwhile is skipped without a call', async () => {
    const { lensDb, eventsDb, request } = setup();
    applyAiVerdict(
      lensDb,
      request.id,
      { verdict: 'close', risk_level: 'low', summary: 's', reasoning: 'r' },
      guardrailContextFor({ lensDb, eventsDb }, request.id),
      NOW
    );
    const client = fakeClient([() => completion(verdictJson())]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('skipped');
    expect(client.calls).toHaveLength(0);
  });

  it('answered during the call is skipped', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([
      () => {
        applyAiVerdict(
          lensDb,
          request.id,
          { verdict: 'close', risk_level: 'low', summary: 'by Claude Code', reasoning: 'r' },
          guardrailContextFor({ lensDb, eventsDb }, request.id),
          NOW
        );
        return completion(verdictJson());
      },
    ]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('skipped');
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.summary).toBe('by Claude Code');
    expect(row?.cost_usd).toBeGreaterThan(0);
  });

  it('account error returns stop with the message', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([
      () => {
        throw new OpenRouterError('account', 'OpenRouter returned HTTP 403: Key limit exceeded', 403);
      },
    ]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toEqual({ stop: 'OpenRouter returned HTTP 403: Key limit exceeded' });
    expect(getAnalysisRequest(lensDb, request.id)?.last_error_kind).toBe('account');
  });

  it('transient error is recorded and failed', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([
      () => {
        throw new OpenRouterError('transient', 'OpenRouter timed out after 60000 ms');
      },
    ]);

    const outcome = await analyzeRequest(aiDeps(lensDb, eventsDb, client), request.id, now);

    expect(outcome).toBe('failed');
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.last_error_kind).toBe('transient');
    expect(row?.last_error).toBe('OpenRouter timed out after 60000 ms');
    expect(client.calls).toHaveLength(1);
  });

  it('unexpected throw is recorded transient', async () => {
    const { lensDb, eventsDb, request } = setup();
    const logger = silentLogger();
    const client = fakeClient([
      () => {
        throw new TypeError('kaboom\nsecond line');
      },
    ]);

    const outcome = await analyzeRequest(
      aiDeps(lensDb, eventsDb, client, { logger }),
      request.id,
      now
    );

    expect(outcome).toBe('failed');
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.last_error_kind).toBe('transient');
    expect(row?.last_error).toBe('unexpected error: kaboom second line');
    expect(logger.errors).toHaveLength(1);
    expect(JSON.stringify(logger.errors[0])).toContain('kaboom second line');
    expect(logger.errors[0].some((a) => a instanceof Error)).toBe(false);
  });

  it('stores error text without control characters, redacted and capped', async () => {
    const { lensDb, eventsDb, request } = setup();
    const client = fakeClient([
      () => {
        throw new OpenRouterError(
          'transient',
          `bad\n\u001b[31mred\u007f sk-secret ${'x'.repeat(600)}`,
          503
        );
      },
    ]);
    const redact = (s: string) => s.replaceAll('sk-secret', '[redacted]');

    await analyzeRequest(aiDeps(lensDb, eventsDb, client, { redact }), request.id, now);

    const error = getAnalysisRequest(lensDb, request.id)?.last_error ?? '';
    expect(error).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(error.startsWith('bad  [31mred  [redacted] ')).toBe(true);
    expect(error).not.toContain('sk-secret');
    expect(error).toHaveLength(500);
  });

  it('the model never sees rejection text', async () => {
    const { lensDb, eventsDb, request } = setup([unblockedAlert]);
    const first = fakeClient([() => completion(verdictJson())]);
    await analyzeRequest(aiDeps(lensDb, eventsDb, first), request.id, now);
    const rejection = getAnalysisRequest(lensDb, request.id)?.last_error ?? '';
    expect(rejection).not.toBe('');

    const second = fakeClient([() => completion(verdictJson())]);
    await analyzeRequest(aiDeps(lensDb, eventsDb, second), request.id, now);

    expect(second.calls).toHaveLength(1);
    expect(second.calls[0].user).not.toContain(rejection);
    expect(second.calls[0].system).not.toContain(rejection);
  });
  it('stamps a rejection at context-build time, so an event during the call re-admits it', async () => {
    const { lensDb, eventsDb, request } = setup();
    const clock = { t: '2026-06-21T12:00:00.000Z' };
    const client = fakeClient([
      () => {
        // Lands after the context was built, and is what the guardrail rejects on.
        eventsDb.conn
          .prepare(
            `INSERT INTO events (received_at, category, signature, source_ip, action, raw, parsed)
             VALUES ('2026-06-21T12:00:30.000Z', 'ips_alert', 'ET SCAN Something', ?, 'allowed', 'raw-line', 1)`
          )
          .run(IP);
        clock.t = '2026-06-21T12:01:00.000Z';
        return completion(verdictJson());
      },
    ]);

    const outcome = await analyzeRequest(
      aiDeps(lensDb, eventsDb, client),
      request.id,
      () => clock.t
    );

    expect(outcome).toBe('rejected');
    const row = getAnalysisRequest(lensDb, request.id);
    expect(row?.rejected_at).toBe('2026-06-21T12:00:00.000Z');
    expect(row?.last_attempt_at).toBe('2026-06-21T12:01:00.000Z');
    expect(undecidedRequests(lensDb, eventsDb)).toEqual([]);
    expect(eligibleRequests(lensDb, eventsDb).map((r) => r.id)).toContain(request.id);
  });
});
