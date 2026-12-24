import { describe, expect, it } from 'vitest';
import { FEEDBACK_CALL, reviewFeedback } from '../../src/ai/feedbackReview.js';
import { AiError } from '../../src/ai/client.js';
import { createLitellmClient } from '../../src/ai/litellmClient.js';
import { applyTrigger } from '../../src/analysis/findings.js';
import { humanClose } from '../../src/analysis/pipeline.js';
import { latestFeedbackReview } from '../../src/db/feedbackReviewsStore.js';
import { markFeedbackConsidered, pendingFeedback } from '../../src/db/findingHistoryStore.js';
import { upsertFinding } from '../../src/db/findingsStore.js';
import { type LensDb, openLensDb } from '../../src/db/lensDb.js';
import {
  createProposal,
  humanChange,
  listProposals,
  rejectProposal,
} from '../../src/db/playbookStore.js';
import { seededEventsDb } from '../helpers.js';
import { aiDeps, completion, fakeClient, MODEL, silentLogger } from './fakes.js';

const CREATED = '2026-12-01T00:00:00.000Z';
const CLOSED_AT = '2026-12-10T00:00:00.000Z';
const NOW = '2026-12-23T00:00:00.000Z';
const now = () => NOW;

interface Proposal {
  op: 'add' | 'edit' | 'retire';
  entry_id: number | null;
  title: string;
  body: string;
  rationale: string;
  finding_ids: number[];
  history_ids: number[];
}

function closedFinding(lensDb: LensDb, ip: string): { findingId: number; historyId: number } {
  const finding = upsertFinding(lensDb, {
    ...applyTrigger(null, 'new_source_ip', CREATED, 'source_ip', ip),
    status: 'attention',
  });
  humanClose(lensDb, finding.id as number, 'not_concern', 'my backup host', CLOSED_AT);
  const row = pendingFeedback(lensDb, 100).find((r) => r.finding_id === finding.id);
  return { findingId: finding.id as number, historyId: row?.id as number };
}

function setup(ips = ['198.51.100.4']) {
  const lensDb = openLensDb(':memory:');
  const eventsDb = seededEventsDb([]);
  const sent = ips.map((ip) => closedFinding(lensDb, ip));
  return { lensDb, eventsDb, sent };
}

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    op: 'add',
    entry_id: null,
    title: 'Backup host',
    body: '198.51.100.4 is the off-site backup target.',
    rationale: 'The operator closed it as not a concern.',
    finding_ids: [],
    history_ids: [],
    ...overrides,
  };
}

function reviewJson(proposals: Proposal[], overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    observations: 'One decision about a backup host.',
    proposals,
    registry_candidates: [],
    summary: 'Proposed one entry.',
    ...overrides,
  });
}

const answers = (json: string, cost = 0.002) => () => completion(json, cost);

function entry(lensDb: LensDb, title: string, body: string) {
  return humanChange(lensDb, { op: 'add', title, body, rationale: 'set up' }, CREATED).entry;
}

const aiProposals = (lensDb: LensDb) =>
  listProposals(lensDb).filter((p) => p.proposed_by === 'ai');

describe('reviewFeedback', () => {
  it('through LiteLLM: proposals and the review record litellm:<model> and the header cost', async () => {
    const { lensDb, eventsDb, sent } = setup();
    const content = reviewJson([
      proposal({ history_ids: [sent[0].historyId], finding_ids: [sent[0].findingId] }),
    ]);
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return new Response(
        JSON.stringify({
          model: 'vendor/reviewer',
          choices: [{ finish_reason: 'stop', message: { content } }],
          usage: { prompt_tokens: 500, completion_tokens: 200 },
        }),
        { status: 200, headers: { 'x-litellm-response-cost': '0.0042' } }
      );
    }) as unknown as typeof fetch;
    const client = createLitellmClient(
      { baseUrl: 'http://litellm.internal:4000', apiKey: null, model: 'review', timeoutMs: 1000 },
      fetchImpl
    );

    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);

    expect(result).toMatchObject({ outcome: 'reviewed', created: 1, cost_usd: 0.0042 });
    expect(bodies[0]).toMatchObject({ model: 'review', max_tokens: 4000 });
    expect(aiProposals(lensDb).map((p) => p.proposed_via)).toEqual(['litellm:vendor/reviewer']);
    expect(latestFeedbackReview(lensDb)).toMatchObject({
      model: 'litellm:vendor/reviewer',
      cost_usd: 0.0042,
      tokens_in: 500,
      tokens_out: 200,
    });
  });

  it('files a valid proposal, marks every sent row and records the review', async () => {
    const { lensDb, eventsDb, sent } = setup(['198.51.100.4', '198.51.100.5']);
    const client = fakeClient([
      answers(reviewJson([proposal({ history_ids: [sent[0].historyId], finding_ids: [sent[0].findingId] })])),
    ]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);

    expect(result).toEqual({
      outcome: 'reviewed',
      rows: 2,
      created: 1,
      skipped: 0,
      cost_usd: 0.002,
      error: null,
    });
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0].opts).toBe(FEEDBACK_CALL);
    expect(FEEDBACK_CALL).toMatchObject({ schemaName: 'feedback_review', maxTokens: 4000 });

    const [created] = aiProposals(lensDb);
    expect(created).toMatchObject({
      op: 'add',
      status: 'pending',
      proposed_by: 'ai',
      proposed_via: `openrouter:${MODEL}`,
      evidence: { finding_ids: [sent[0].findingId], history_ids: [sent[0].historyId] },
    });
    expect(MODEL).toBe('anthropic/claude-haiku-5.5');
    expect(pendingFeedback(lensDb, 100)).toEqual([]);
    expect(latestFeedbackReview(lensDb)).toMatchObject({
      model: `openrouter:${MODEL}`,
      rows_sent: 2,
      proposals_created: 1,
      proposals_skipped: 0,
      tokens_in: 1000,
      tokens_cached: 400,
      tokens_out: 150,
      cost_usd: 0.002,
      summary: 'Proposed one entry.',
      error: null,
      error_kind: null,
    });
  });

  it('returns nothing, and writes nothing, with no unreviewed rows', async () => {
    const lensDb = openLensDb(':memory:');
    const client = fakeClient([answers(reviewJson([]))]);
    const result = await reviewFeedback(aiDeps(lensDb, seededEventsDb([]), client), now);
    expect(result.outcome).toBe('nothing');
    expect(client.calls).toHaveLength(0);
    expect(latestFeedbackReview(lensDb)).toBeNull();
  });

  describe('skips', () => {
    it('skips a proposal citing an unsent history id and still files the next one', async () => {
      const { lensDb, eventsDb, sent } = setup();
      const client = fakeClient([
        answers(
          reviewJson([
            proposal({ title: 'Cites a stranger', history_ids: [9999] }),
            proposal({ history_ids: [sent[0].historyId] }),
          ])
        ),
      ]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ outcome: 'reviewed', created: 1, skipped: 1 });
      const review = latestFeedbackReview(lensDb);
      expect(review?.skipped).toHaveLength(1);
      expect(review?.skipped[0]).toMatchObject({ title: 'Cites a stranger' });
      expect(review?.skipped[0].reason).toMatch(/not sent/);
      expect(aiProposals(lensDb).map((p) => p.title)).toEqual(['Backup host']);
    });

    it('skips a proposal citing an unsent finding id', async () => {
      const { lensDb, eventsDb } = setup();
      const client = fakeClient([answers(reviewJson([proposal({ finding_ids: [9999] })]))]);
      await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(latestFeedbackReview(lensDb)?.skipped[0].reason).toMatch(/not sent/);
      expect(aiProposals(lensDb)).toEqual([]);
    });

    it('skips an edit of an unknown entry, a retire of a retired one and an add naming an entry', async () => {
      const { lensDb, eventsDb } = setup();
      const retired = entry(lensDb, 'Old', 'old text');
      humanChange(lensDb, { op: 'retire', entry_id: retired.id }, CREATED);
      const client = fakeClient([
        answers(
          reviewJson([
            proposal({ op: 'edit', entry_id: 4242, title: 'X', body: 'Y' }),
            proposal({ op: 'retire', entry_id: retired.id }),
            proposal({ op: 'add', entry_id: retired.id, title: 'New' }),
          ])
        ),
      ]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ outcome: 'reviewed', created: 0, skipped: 3 });
      const reasons = latestFeedbackReview(lensDb)?.skipped.map((s) => s.reason);
      expect(reasons?.[0]).toMatch(/not an active entry/);
      expect(reasons?.[1]).toMatch(/not an active entry/);
      expect(reasons?.[2]).toMatch(/must not name an entry_id/);
    });

    it('skips an edit repeating a rejected edit of the same entry, but files a different body', async () => {
      const { lensDb, eventsDb } = setup();
      const e = entry(lensDb, 'Backups', 'old text');
      const rejected = createProposal(
        lensDb,
        {
          op: 'edit',
          entry_id: e.id,
          title: 'Backups',
          body: 'rejected text',
          rationale: 'r',
          evidence: { finding_ids: [], history_ids: [] },
          proposed_by: 'ai',
        },
        CREATED
      );
      rejectProposal(lensDb, rejected.id, null, CREATED);
      const client = fakeClient([
        answers(
          reviewJson([
            proposal({ op: 'edit', entry_id: e.id, title: 'Backups', body: '  rejected text ' }),
            proposal({ op: 'edit', entry_id: e.id, title: 'Backups', body: 'new text' }),
          ])
        ),
      ]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ created: 1, skipped: 1 });
      expect(latestFeedbackReview(lensDb)?.skipped[0].reason).toMatch(/repeats/);
      expect(listProposals(lensDb, { status: 'pending' }).map((p) => p.body)).toEqual(['new text']);
    });

    it('skips a retire of an entry that already has a pending retire', async () => {
      const { lensDb, eventsDb } = setup();
      const e = entry(lensDb, 'Backups', 'text');
      createProposal(
        lensDb,
        {
          op: 'retire',
          entry_id: e.id,
          title: '',
          body: '',
          rationale: 'r',
          evidence: { finding_ids: [], history_ids: [] },
          proposed_by: 'ai',
        },
        CREATED
      );
      const client = fakeClient([answers(reviewJson([proposal({ op: 'retire', entry_id: e.id })]))]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ created: 0, skipped: 1 });
      expect(latestFeedbackReview(lensDb)?.skipped[0].reason).toMatch(/repeats/);
      expect(listProposals(lensDb, { status: 'pending' })).toHaveLength(1);
    });

    it("skips an unchanged edit with the store's message", async () => {
      const { lensDb, eventsDb } = setup();
      const e = entry(lensDb, 'Backups', 'text');
      const client = fakeClient([
        answers(reviewJson([proposal({ op: 'edit', entry_id: e.id, title: 'Backups', body: 'text' })])),
      ]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ outcome: 'reviewed', created: 0, skipped: 1 });
      expect(latestFeedbackReview(lensDb)?.skipped[0].reason).toBe('edit does not change the entry');
    });

    it("skips a blank add with the store's message and files the rest", async () => {
      const { lensDb, eventsDb } = setup();
      const client = fakeClient([answers(reviewJson([proposal({ title: '   ' }), proposal()]))]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ created: 1, skipped: 1 });
      expect(latestFeedbackReview(lensDb)?.skipped[0].reason).toMatch(/title and body are required/);
    });
  });

  it('does not retry a cut-off answer: one call, nothing marked or filed, the cost kept', async () => {
    const { lensDb, eventsDb } = setup();
    const usage = { tokens_in: 900, tokens_cached: 0, tokens_out: 4000, cost_usd: 0.01 };
    const client = fakeClient([
      () => {
        throw new AiError('invalid_output', 'cut off at 4000 tokens', 200, usage, false);
      },
    ]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(client.calls).toHaveLength(1);
    expect(result).toMatchObject({ outcome: 'failed', created: 0, skipped: 0, cost_usd: 0.01 });
    expect(result.error).toMatch(/cut off/);
    expect(pendingFeedback(lensDb, 100)).toHaveLength(1);
    expect(aiProposals(lensDb)).toEqual([]);
    expect(lensDb.conn.prepare('SELECT COUNT(*) AS n FROM ai_feedback_reviews').get()).toEqual({ n: 1 });
    expect(latestFeedbackReview(lensDb)).toMatchObject({
      model: `openrouter:${MODEL}`,
      error_kind: 'invalid_output',
      cost_usd: 0.01,
      tokens_out: 4000,
      proposals_created: 0,
      rows_sent: 1,
    });
  });

  describe('duplicates', () => {
    it('files only the first of two adds with the same title', async () => {
      const { lensDb, eventsDb } = setup();
      const client = fakeClient([
        answers(reviewJson([proposal(), proposal({ title: ' backup HOST ', body: 'other' })])),
      ]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ created: 1, skipped: 1 });
      expect(latestFeedbackReview(lensDb)?.skipped[0].reason).toMatch(/repeats/);
    });

    it("skips an add titled like an active entry", async () => {
      const { lensDb, eventsDb } = setup();
      entry(lensDb, 'Backup host', 'already known');
      const client = fakeClient([answers(reviewJson([proposal()]))]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ created: 0, skipped: 1 });
      expect(latestFeedbackReview(lensDb)?.skipped[0].reason).toMatch(/repeats/);
    });

    it('checks against a pending proposal filed while the call ran', async () => {
      const { lensDb, eventsDb } = setup();
      const client = fakeClient([
        () => {
          createProposal(
            lensDb,
            {
              op: 'add',
              title: 'Backup host',
              body: 'from a Claude Code session',
              rationale: 'r',
              evidence: { finding_ids: [], history_ids: [] },
              proposed_by: 'ai',
            },
            NOW
          );
          return completion(reviewJson([proposal()]));
        },
      ]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ created: 0, skipped: 1 });
      expect(latestFeedbackReview(lensDb)?.skipped[0].reason).toMatch(/repeats/);
    });
  });

  it("files a retire with empty title and body, taking the entry's text and keeping the rationale", async () => {
    const { lensDb, eventsDb } = setup();
    const e = entry(lensDb, 'Backups', 'the old backup host');
    const client = fakeClient([
      answers(
        reviewJson([
          proposal({ op: 'retire', entry_id: e.id, title: '', body: '', rationale: 'The host was decommissioned.' }),
        ])
      ),
    ]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(result).toMatchObject({ created: 1, skipped: 0 });
    expect(aiProposals(lensDb)).toEqual([
      expect.objectContaining({
        op: 'retire',
        entry_id: e.id,
        title: 'Backups',
        body: 'the old backup host',
        rationale: 'The host was decommissioned.',
      }),
    ]);
  });

  describe('length caps', () => {
    it('skips an add and an edit over the cap, keeping the clipped text, and files neither', async () => {
      const { lensDb, eventsDb } = setup();
      const e = entry(lensDb, 'Backups', 'old text');
      const client = fakeClient([
        answers(
          reviewJson([
            proposal({ title: 'a'.repeat(130) }),
            proposal({ op: 'edit', entry_id: e.id, title: 'Backups', body: 'b'.repeat(1001) }),
          ])
        ),
      ]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ outcome: 'reviewed', created: 0, skipped: 2 });
      expect(aiProposals(lensDb)).toEqual([]);
      expect(latestFeedbackReview(lensDb)?.skipped).toEqual([
        expect.objectContaining({ op: 'add', title: 'a'.repeat(120), reason: 'title over 120 characters' }),
        expect.objectContaining({ op: 'edit', body: 'b'.repeat(1000), reason: 'body over 1000 characters' }),
      ]);
    });

    it('files a body of exactly 1000 characters', async () => {
      const { lensDb, eventsDb } = setup();
      const client = fakeClient([answers(reviewJson([proposal({ body: ` ${'b'.repeat(1000)} ` })]))]);
      const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
      expect(result).toMatchObject({ created: 1, skipped: 0 });
      expect(aiProposals(lensDb)[0].body).toBe('b'.repeat(1000));
    });
  });

  it('checks the first 5 proposals and skips the rest as over limit', async () => {
    const { lensDb, eventsDb } = setup();
    const seven = Array.from({ length: 7 }, (_, i) => proposal({ title: `Entry ${i}` }));
    const client = fakeClient([answers(reviewJson(seven))]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(result).toMatchObject({ created: 5, skipped: 2 });
    const skipped = latestFeedbackReview(lensDb)?.skipped;
    expect(skipped?.map((s) => [s.title, s.reason])).toEqual([
      ['Entry 5', 'over limit'],
      ['Entry 6', 'over limit'],
    ]);
  });

  it('retries a parse failure once and adds up the cost of both calls', async () => {
    const { lensDb, eventsDb } = setup();
    const client = fakeClient([answers('not json', 0.001), answers(reviewJson([proposal()]), 0.002)]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(client.calls).toHaveLength(2);
    expect(result).toMatchObject({ outcome: 'reviewed', created: 1 });
    expect(result.cost_usd).toBeCloseTo(0.003);
    expect(latestFeedbackReview(lensDb)).toMatchObject({ tokens_in: 2000, tokens_out: 300 });
    expect(latestFeedbackReview(lensDb)?.cost_usd).toBeCloseTo(0.003);
  });

  it('fails as invalid_output after two unusable answers, marking nothing', async () => {
    const { lensDb, eventsDb } = setup();
    const client = fakeClient([answers('not json')]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(client.calls).toHaveLength(2);
    expect(result.outcome).toBe('failed');
    expect(latestFeedbackReview(lensDb)?.error_kind).toBe('invalid_output');
    expect(pendingFeedback(lensDb, 100)).toHaveLength(1);
  });

  it('stops on an account error and marks nothing', async () => {
    const { lensDb, eventsDb } = setup();
    const client = fakeClient([
      () => {
        throw new AiError('account', 'OpenRouter returned HTTP 403: Key limit exceeded', 403);
      },
    ]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(result.outcome).toEqual({ stop: 'OpenRouter returned HTTP 403: Key limit exceeded' });
    expect(client.calls).toHaveLength(1);
    expect(pendingFeedback(lensDb, 100)).toHaveLength(1);
    expect(aiProposals(lensDb)).toEqual([]);
    expect(latestFeedbackReview(lensDb)).toMatchObject({ error_kind: 'account', rows_sent: 1 });
  });

  it('still files proposals when a row was marked while the call ran', async () => {
    const { lensDb, eventsDb, sent } = setup(['198.51.100.4', '198.51.100.5']);
    const client = fakeClient([
      () => {
        markFeedbackConsidered(lensDb, [sent[0].historyId], NOW);
        return completion(reviewJson([proposal({ history_ids: [sent[0].historyId] })]));
      },
    ]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(result).toMatchObject({ outcome: 'reviewed', created: 1 });
    expect(pendingFeedback(lensDb, 100)).toEqual([]);
  });

  it('does not mark a row that arrived while the call ran', async () => {
    const { lensDb, eventsDb } = setup();
    let late = 0;
    const client = fakeClient([
      () => {
        late = closedFinding(lensDb, '198.51.100.9').historyId;
        return completion(reviewJson([]));
      },
    ]);
    await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(pendingFeedback(lensDb, 100).map((r) => r.id)).toEqual([late]);
  });

  it('marks a row whose finding is gone without sending it', async () => {
    const { lensDb, eventsDb, sent } = setup(['198.51.100.4', '198.51.100.5']);
    lensDb.conn.exec('PRAGMA foreign_keys = OFF');
    lensDb.conn.prepare('DELETE FROM findings WHERE id = ?').run(sent[1].findingId);
    const client = fakeClient([answers(reviewJson([]))]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(result).toMatchObject({ outcome: 'reviewed', rows: 1 });
    expect(client.calls[0].user).not.toContain(`"history_id":${sent[1].historyId}`);
    expect(client.calls[0].user).toContain(`"history_id":${sent[0].historyId}`);
    expect(pendingFeedback(lensDb, 100)).toEqual([]);
  });

  it('marks the rows and calls nothing when every finding is gone', async () => {
    const { lensDb, eventsDb, sent } = setup();
    lensDb.conn.exec('PRAGMA foreign_keys = OFF');
    lensDb.conn.prepare('DELETE FROM findings WHERE id = ?').run(sent[0].findingId);
    const client = fakeClient([answers(reviewJson([]))]);
    const result = await reviewFeedback(aiDeps(lensDb, eventsDb, client), now);
    expect(result.outcome).toBe('nothing');
    expect(client.calls).toHaveLength(0);
    expect(pendingFeedback(lensDb, 100)).toEqual([]);
    expect(latestFeedbackReview(lensDb)).toBeNull();
  });

  it('stores and logs an error with the key redacted', async () => {
    const { lensDb, eventsDb } = setup();
    const logger = silentLogger();
    const client = fakeClient([
      () => {
        throw new AiError('transient', 'bad gateway for key sk-or-FAKEKEY', 502);
      },
    ]);
    const deps = aiDeps(lensDb, eventsDb, client, {
      logger,
      redact: (s) => s.replaceAll('sk-or-FAKEKEY', '[redacted]'),
    });
    const result = await reviewFeedback(deps, now);
    expect(result).toMatchObject({ outcome: 'failed', error: 'bad gateway for key [redacted]' });
    expect(latestFeedbackReview(lensDb)).toMatchObject({
      error: 'bad gateway for key [redacted]',
      error_kind: 'transient',
    });
    expect(logger.infos).toEqual([
      [`AI feedback review: 1 rows, 0 proposals, 0 skipped · openrouter:${MODEL} · $0.0000: bad gateway for key [redacted]`],
    ]);
    expect(JSON.stringify(logger.infos)).not.toContain('FAKEKEY');
  });

  it('redacts model text stored in the review row', async () => {
    const { lensDb, eventsDb } = setup();
    const client = fakeClient([
      answers(
        reviewJson([proposal({ title: 'KEY title', history_ids: [9999] })], {
          summary: 'KEY in summary',
          registry_candidates: [{ host: 'KEY host', port: 22, service: 'ssh', why: 'KEY why' }],
        })
      ),
    ]);
    const deps = aiDeps(lensDb, eventsDb, client, { redact: (s) => s.replaceAll('KEY', '[r]') });
    await reviewFeedback(deps, now);
    const review = latestFeedbackReview(lensDb);
    expect(JSON.stringify(review)).not.toContain('KEY');
    expect(review?.summary).toBe('[r] in summary');
  });

  it('redacts a filed proposal and the answering model wherever they are stored or logged', async () => {
    const { lensDb, eventsDb } = setup();
    const logger = silentLogger();
    const client = fakeClient([
      () => ({
        ...completion(reviewJson([proposal({ title: 'KEY title', body: 'KEY body', rationale: 'KEY rationale' })])),
        model: 'vendor/KEY-model',
      }),
    ]);
    const deps = aiDeps(lensDb, eventsDb, client, { logger, redact: (s) => s.replaceAll('KEY', '[r]') });
    const result = await reviewFeedback(deps, now);
    expect(result).toMatchObject({ created: 1 });
    expect(aiProposals(lensDb)).toEqual([
      expect.objectContaining({
        title: '[r] title',
        body: '[r] body',
        rationale: '[r] rationale',
        proposed_via: 'openrouter:vendor/[r]-model',
      }),
    ]);
    expect(latestFeedbackReview(lensDb)?.model).toBe('openrouter:vendor/[r]-model');
    expect(JSON.stringify(logger.infos)).not.toContain('KEY');
  });
});
