import { describe, expect, it, vi } from 'vitest';
import { analyzeRequestDetailed } from '../../src/ai/analyzeRequest.js';
import { reviewFeedback } from '../../src/ai/feedbackReview.js';
import { OpenRouterError } from '../../src/ai/openrouterClient.js';
import { createAiRunner, eligibleRequests, undecidedRequests } from '../../src/ai/runner.js';
import { guardrailContextFor } from '../../src/analysis/guardrailContext.js';
import { applyTrigger } from '../../src/analysis/findings.js';
import { applyAiVerdict, humanClose } from '../../src/analysis/pipeline.js';
import { getAnalysisRequest, recordAttemptFailure } from '../../src/db/analysisRequestsStore.js';
import type { EventsDb } from '../../src/db/eventsDb.js';
import { upsertFinding } from '../../src/db/findingsStore.js';
import { type LensDb, openLensDb } from '../../src/db/lensDb.js';
import { seededEventsDb } from '../helpers.js';
import {
  aiDeps,
  completion,
  FIRST_SEEN,
  fakeClient,
  MODEL,
  queuedFor,
  silentLogger,
  verdictJson,
} from './fakes.js';

// The real analyzer, spied on so one test can call the runner's wrapped client.
vi.mock('../../src/ai/analyzeRequest.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/ai/analyzeRequest.js')>();
  return { ...actual, analyzeRequestDetailed: vi.fn(actual.analyzeRequestDetailed) };
});
vi.mock('../../src/ai/feedbackReview.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/ai/feedbackReview.js')>();
  return { ...actual, reviewFeedback: vi.fn(actual.reviewFeedback) };
});

const REJECTED_AT = '2026-06-21T00:00:00.000Z';
const ip = (n: number) => `198.51.100.${n}`;

function reject(lensDb: LensDb, id: number) {
  recordAttemptFailure(lensDb, id, {
    at: REJECTED_AT,
    by: 'openrouter:test',
    error: 'closing requires an operator-backed citation',
    kind: 'rejected',
  });
}

const closes = () => completion(verdictJson());

function setup(count: number, events: Parameters<typeof seededEventsDb>[0] = []) {
  const lensDb = openLensDb(':memory:');
  const eventsDb: EventsDb = seededEventsDb(events);
  const requests = Array.from({ length: count }, (_, i) => queuedFor(lensDb, ip(i + 1)));
  return { lensDb, eventsDb, requests };
}

describe('eligibility', () => {
  it('queue run skips undecided, re-admits after new events', async () => {
    const before = setup(2);
    reject(before.lensDb, before.requests[0].id);

    expect(undecidedRequests(before.lensDb, before.eventsDb).map((r) => r.id)).toEqual([
      before.requests[0].id,
    ]);
    const runner = createAiRunner(
      aiDeps(before.lensDb, before.eventsDb, fakeClient([closes]))
    );
    const started = runner.start({});
    expect(started).not.toBe('busy');
    expect(started).toMatchObject({ total: 1, ineligible: 1, kind: 'queue', state: 'running' });
    await runner.idle();
    expect(getAnalysisRequest(before.lensDb, before.requests[0].id)?.status).toBe('pending');

    const after = setup(2, [
      { received_at: '2026-06-22T00:00:00.000Z', category: 'ips_alert', source_ip: ip(1) },
    ]);
    reject(after.lensDb, after.requests[0].id);
    expect(undecidedRequests(after.lensDb, after.eventsDb)).toEqual([]);
    expect(eligibleRequests(after.lensDb, after.eventsDb).map((r) => r.id)).toContain(
      after.requests[0].id
    );
  });

  it('other failure kinds never make a request ineligible', () => {
    const { lensDb, eventsDb, requests } = setup(1);
    recordAttemptFailure(lensDb, requests[0].id, {
      at: REJECTED_AT,
      by: 'openrouter:test',
      error: 'timed out',
      kind: 'transient',
    });

    expect(eligibleRequests(lensDb, eventsDb)).toHaveLength(1);
  });

  it('an account-failed request goes after the others, whatever its severity', async () => {
    const { lensDb, eventsDb, requests } = setup(2);
    const [a, b] = requests;
    lensDb.conn
      .prepare('UPDATE findings SET severity_score = ? WHERE id = ?')
      .run(90, a.finding_id);
    lensDb.conn
      .prepare('UPDATE findings SET severity_score = ? WHERE id = ?')
      .run(10, b.finding_id);
    expect(eligibleRequests(lensDb, eventsDb).map((r) => r.id)).toEqual([a.id, b.id]);
    recordAttemptFailure(lensDb, a.id, {
      at: REJECTED_AT,
      by: 'openrouter:test',
      error: 'OpenRouter returned HTTP 403: flagged',
      kind: 'account',
    });

    expect(eligibleRequests(lensDb, eventsDb).map((r) => r.id)).toEqual([b.id, a.id]);
    const client = fakeClient([closes]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));
    runner.start({});
    await runner.idle();
    expect(client.calls[0].user).toContain(ip(2));
  });

  it('queue run takes at most 25 eligible', async () => {
    const { lensDb, eventsDb } = setup(27);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, fakeClient([closes])));

    const started = runner.start({});
    await runner.idle();

    expect(started).toMatchObject({ total: 25 });
    expect(runner.status()).toMatchObject({ state: 'idle', done: 25, closed: 25 });
  });
});

describe('createAiRunner', () => {
  it("forwards a call's options through its cost-counting client", async () => {
    const { lensDb, eventsDb } = setup(1);
    const client = fakeClient([closes]);
    const opts = { schemaName: 'feedback_review', schema: { type: 'object' }, maxTokens: 4000 };
    vi.mocked(analyzeRequestDetailed).mockImplementationOnce(async (deps) => {
      await deps.client.complete('s', 'u', opts);
      return { outcome: 'skipped', error: null };
    });
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));
    runner.start({});
    await runner.idle();

    expect(client.calls).toEqual([{ system: 's', user: 'u', opts }]);
  });

  it('starts idle', () => {
    const { lensDb, eventsDb } = setup(0);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, fakeClient([closes])));

    expect(runner.status()).toMatchObject({ state: 'idle', kind: null, total: 0 });
  });

  it('a queue run tallies outcomes and cost', async () => {
    const { lensDb, eventsDb } = setup(2);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, fakeClient([closes])));

    runner.start({});
    await runner.idle();

    const status = runner.status();
    expect(status).toMatchObject({
      state: 'idle',
      kind: 'queue',
      request_id: null,
      total: 2,
      done: 2,
      closed: 2,
      failed: 0,
      first_error: null,
    });
    expect(status.cost_usd).toBeCloseTo(0.004);
    expect(status.started_at).not.toBeNull();
    expect(status.finished_at).not.toBeNull();
  });

  it('logs one line per request and a summary', async () => {
    const { lensDb, eventsDb, requests } = setup(2);
    const logger = silentLogger();
    const client = fakeClient([
      closes,
      () => {
        throw new OpenRouterError('transient', 'OpenRouter returned HTTP 502: bad gateway', 502);
      },
    ]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client, { logger }));

    runner.start({});
    await runner.idle();

    const lines = logger.infos.map((args) => args.join(' '));
    const [first, second] = requests;
    expect(lines).toEqual([
      `AI run: request ${first.id} (finding ${first.finding_id}) closed · ${MODEL} · $0.0020`,
      `AI run: request ${second.id} (finding ${second.finding_id}) failed · ${client.model} · $0.0000: OpenRouter returned HTTP 502: bad gateway`,
      'AI run finished: 2/2 done, 1 closed, 0 need you, 0 rejected, 1 failed, 0 skipped, $0.0020',
    ]);
  });

  it('account error stops the run', async () => {
    const { lensDb, eventsDb, requests } = setup(3);
    const client = fakeClient([
      () => {
        throw new OpenRouterError('account', 'OpenRouter returned HTTP 403: Key limit exceeded', 403);
      },
      closes,
    ]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));

    runner.start({});
    await runner.idle();

    expect(runner.status()).toMatchObject({
      state: 'idle',
      total: 3,
      done: 1,
      first_error: 'OpenRouter returned HTTP 403: Key limit exceeded',
    });
    expect(client.calls).toHaveLength(1);
    const touched = requests.filter((r) => getAnalysisRequest(lensDb, r.id)?.last_attempt_at);
    expect(touched).toHaveLength(1);
  });

  it('transient continues', async () => {
    const { lensDb, eventsDb } = setup(3);
    const client = fakeClient([
      () => {
        throw new OpenRouterError('transient', 'OpenRouter returned HTTP 503: busy', 503);
      },
      closes,
    ]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));

    runner.start({});
    await runner.idle();

    expect(runner.status()).toMatchObject({
      done: 3,
      failed: 1,
      closed: 2,
      first_error: 'OpenRouter returned HTTP 503: busy',
    });
  });

  it('run cost includes a billed call that failed', async () => {
    const { lensDb, eventsDb } = setup(1);
    const client = fakeClient([
      () => {
        throw new OpenRouterError('invalid_output', 'OpenRouter refused: no', 200, {
          tokens_in: 900,
          tokens_cached: 0,
          tokens_out: 20,
          cost_usd: 0.003,
        });
      },
      closes,
    ]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));

    runner.start({});
    await runner.idle();

    expect(runner.status()).toMatchObject({ closed: 1 });
    expect(runner.status().cost_usd).toBeCloseTo(0.005);
  });

  it('a request answered during a failing call counts as skipped', async () => {
    const { lensDb, eventsDb, requests } = setup(1);
    const client = fakeClient([
      () => {
        applyAiVerdict(
          lensDb,
          requests[0].id,
          { verdict: 'close', risk_level: 'low', summary: 'by Claude Code', reasoning: 'r' },
          guardrailContextFor({ lensDb, eventsDb }, requests[0].id),
          '2026-06-21T12:00:00.000Z'
        );
        throw new OpenRouterError('transient', 'OpenRouter timed out after 60000 ms');
      },
    ]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));

    runner.start({});
    await runner.idle();

    expect(runner.status()).toMatchObject({ skipped: 1, failed: 0, first_error: null });
  });

  it("second start while running returns 'busy'", async () => {
    const { lensDb, eventsDb } = setup(1);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, fakeClient([closes])));

    runner.start({});
    expect(runner.start({})).toBe('busy');
    await runner.idle();
    expect(runner.start({})).not.toBe('busy');
    await runner.idle();
  });

  it('single run analyzes a rejected request', async () => {
    const { lensDb, eventsDb, requests } = setup(2);
    reject(lensDb, requests[0].id);
    const client = fakeClient([closes]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));

    const started = runner.start({ requestId: requests[0].id });
    await runner.idle();

    expect(started).toMatchObject({ kind: 'single', request_id: requests[0].id, total: 1 });
    expect(client.calls).toHaveLength(1);
    expect(getAnalysisRequest(lensDb, requests[0].id)?.status).toBe('answered');
    expect(getAnalysisRequest(lensDb, requests[1].id)?.status).toBe('pending');
    expect(runner.status()).toMatchObject({ closed: 1, done: 1 });
  });

  it('a run never rejects when the analyzer throws past its own handling', async () => {
    const { lensDb, eventsDb } = setup(1);
    const deps = aiDeps(lensDb, eventsDb, fakeClient([closes]));
    // Recording the failure itself fails: the database is gone.
    const runner = createAiRunner({
      ...deps,
      client: {
        model: 'm',
        complete: async () => {
          lensDb.conn.close();
          throw new Error('boom');
        },
      },
    });

    runner.start({});
    await expect(runner.idle()).resolves.toBeUndefined();
    expect(runner.status()).toMatchObject({ state: 'idle', failed: 1, done: 1 });
  });

  it('logs only the cleaned, redacted message when the analyzer throws', async () => {
    const { lensDb, eventsDb } = setup(1);
    const logger = silentLogger();
    const deps = aiDeps(lensDb, eventsDb, fakeClient([closes]), {
      logger,
      redact: (s) => s.replaceAll('open', '[redacted]'),
    });
    const runner = createAiRunner({
      ...deps,
      client: {
        model: 'm',
        complete: async () => {
          lensDb.conn.close();
          throw new Error('boom');
        },
      },
    });

    runner.start({});
    await runner.idle();

    const runLines = logger.errors.filter((args) => String(args[0]).startsWith('AI run'));
    expect(runLines).toHaveLength(1);
    expect(runLines[0]).toHaveLength(1);
    // The closed database's own error, passed through deps.redact.
    expect(runLines[0][0]).toBe('AI run: request 1 could not be processed: database is not [redacted]');
    expect(logger.errors.flat().some((a) => a instanceof Error)).toBe(false);
  });
});

// An operator decision awaiting feedback review, on a finding of its own.
function humanClosed(lensDb: LensDb, address: string) {
  const finding = upsertFinding(lensDb, {
    ...applyTrigger(null, 'new_source_ip', FIRST_SEEN, 'source_ip', address),
    status: 'attention',
  });
  humanClose(lensDb, finding.id as number, 'not_concern', 'my backup host', FIRST_SEEN);
}

const reviewJson = (proposals: unknown[] = []) =>
  JSON.stringify({
    observations: 'One decision.',
    proposals,
    registry_candidates: [],
    summary: 'Reviewed.',
  });

const addProposal = (title: string) => ({
  op: 'add',
  entry_id: null,
  title,
  body: 'body',
  rationale: 'why',
  finding_ids: [],
  history_ids: [],
});

// A reply that waits until released.
function held(reply: () => ReturnType<typeof completion>) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const gated = async () => {
    await gate;
    return reply();
  };
  return { reply: gated, release };
}

describe('startFeedback', () => {
  it("returns 'nothing' with no unreviewed rows, and starts nothing", () => {
    const { lensDb, eventsDb } = setup(0);
    const client = fakeClient([closes]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));

    expect(runner.startFeedback()).toBe('nothing');
    expect(runner.status()).toMatchObject({ state: 'idle', kind: null });
    expect(client.calls).toEqual([]);
  });

  it('shares the lock with analysis runs, both ways', async () => {
    const { lensDb, eventsDb } = setup(1);
    humanClosed(lensDb, ip(50));
    const review = held(() => completion(reviewJson()));
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, fakeClient([review.reply])));

    expect(runner.startFeedback()).toMatchObject({ state: 'running', kind: 'feedback' });
    expect(runner.start({})).toBe('busy');
    expect(runner.startFeedback()).toBe('busy');
    review.release();
    await runner.idle();

    const analysis = held(closes);
    const second = createAiRunner(aiDeps(lensDb, eventsDb, fakeClient([analysis.reply])));
    humanClosed(lensDb, ip(51));
    expect(second.start({})).toMatchObject({ kind: 'queue' });
    expect(second.startFeedback()).toBe('busy');
    analysis.release();
    await second.idle();
  });

  it('reports the review in status().feedback, and null for analysis runs', async () => {
    const { lensDb, eventsDb } = setup(1);
    humanClosed(lensDb, ip(50));
    humanClosed(lensDb, ip(51));
    const answer = reviewJson([addProposal('Backup host'), addProposal('Backup host')]);
    const client = fakeClient([() => completion(answer, 0.003), closes]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));

    const started = runner.startFeedback();
    expect(started).toMatchObject({ total: 1, done: 0, feedback: null });
    await runner.idle();

    const status = runner.status();
    expect(status).toMatchObject({
      state: 'idle',
      kind: 'feedback',
      request_id: null,
      total: 1,
      done: 1,
      failed: 0,
      first_error: null,
      feedback: { rows_sent: 2, proposals_created: 1, proposals_skipped: 1 },
    });
    expect(status.cost_usd).toBeCloseTo(0.003);
    expect(status.finished_at).not.toBeNull();

    runner.start({});
    await runner.idle();
    expect(runner.status()).toMatchObject({ kind: 'queue', feedback: null });
  });

  it('counts a failed or stopped review in failed, with its error', async () => {
    const { lensDb, eventsDb } = setup(0);
    humanClosed(lensDb, ip(50));
    const client = fakeClient([
      () => {
        throw new OpenRouterError('account', 'OpenRouter returned HTTP 402: no credit', 402);
      },
    ]);
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, client));

    runner.startFeedback();
    await runner.idle();

    expect(runner.status()).toMatchObject({
      done: 1,
      failed: 1,
      first_error: 'OpenRouter returned HTTP 402: no credit',
      feedback: { rows_sent: 1, proposals_created: 0, proposals_skipped: 0 },
    });
  });

  it('never rejects when the review throws past its own handling', async () => {
    const { lensDb, eventsDb } = setup(0);
    humanClosed(lensDb, ip(50));
    const logger = silentLogger();
    vi.mocked(reviewFeedback).mockRejectedValueOnce(new Error('boom'));
    const runner = createAiRunner(aiDeps(lensDb, eventsDb, fakeClient([closes]), { logger }));

    runner.startFeedback();
    await expect(runner.idle()).resolves.toBeUndefined();

    expect(runner.status()).toMatchObject({
      state: 'idle',
      done: 1,
      failed: 1,
      first_error: 'the review could not be processed',
    });
    expect(logger.errors.map(String)).toEqual(['AI feedback review could not be processed: boom']);
  });

  it("passes the runner's redact to the review", async () => {
    const { lensDb, eventsDb } = setup(0);
    humanClosed(lensDb, ip(50));
    const redact = (s: string) => s.replaceAll('secret', '[redacted]');
    const answer = reviewJson([addProposal('a secret title')]);
    const runner = createAiRunner(
      aiDeps(lensDb, eventsDb, fakeClient([() => completion(answer)]), { redact })
    );

    runner.startFeedback();
    await runner.idle();

    expect(vi.mocked(reviewFeedback).mock.lastCall?.[0].redact).toBe(redact);
    const titles = lensDb.conn
      .prepare("SELECT title FROM playbook_proposals WHERE proposed_by = 'ai'")
      .all()
      .map((r) => (r as { title: string }).title);
    expect(titles).toEqual(['a [redacted] title']);
  });
});
