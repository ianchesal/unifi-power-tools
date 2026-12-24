import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiError } from '../../src/ai/client.js';
import { createLitellmClient } from '../../src/ai/litellmClient.js';
import { applyTrigger } from '../../src/analysis/findings.js';
import { humanClose } from '../../src/analysis/pipeline.js';
import { getAnalysisRequest, recordAiVerdict } from '../../src/db/analysisRequestsStore.js';
import { upsertFinding } from '../../src/db/findingsStore.js';
import type { LensDb } from '../../src/db/lensDb.js';
import type { Logger } from '../../src/logger.js';
import { type AppDeps, createApp } from '../../src/server.js';
import {
  completion,
  FIRST_SEEN,
  fakeClient,
  queuedFor,
  silentLogger,
  verdictJson,
} from '../ai/fakes.js';
import { appDeps, baseConfig, loginAgent } from '../helpers.js';

const KEY = 'sk-or-test-0123456789';
const aiConfig = {
  ...baseConfig,
  ai: { provider: 'openrouter' as const, apiKey: KEY, model: 'test/model', timeoutMs: 1000 },
};
const closes = () => completion(verdictJson(), 0.002);

async function setup(overrides: Partial<AppDeps> = {}, config = aiConfig) {
  const deps = appDeps({ aiClient: fakeClient([closes]), ...overrides });
  const agent = await loginAgent(createApp(deps, config));
  return { deps, agent };
}

type Agent = Awaited<ReturnType<typeof loginAgent>>;

async function finishedRun(agent: Agent) {
  for (let i = 0; i < 200; i++) {
    const res = await agent.get('/api/ai/run');
    if (res.body.run?.state === 'idle') return res;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('the run did not finish');
}

// A client whose call stays open until released.
function heldClient() {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const client = fakeClient([
    async () => {
      await held;
      return closes();
    },
  ]);
  return { client, release };
}

afterEach(() => vi.restoreAllMocks());

describe('/api/ai/run', () => {
  it('GET without a session is 401', async () => {
    const app = createApp(appDeps({ aiClient: fakeClient([closes]) }), aiConfig);
    expect((await request(app).get('/api/ai/run')).status).toBe(401);
    expect((await request(app).post('/api/ai/run').send({})).status).toBe(401);
  });

  it('POST without JSON is 415', async () => {
    const { agent } = await setup();
    expect((await agent.post('/api/ai/run').type('form').send('request_id=1')).status).toBe(415);
  });

  it('AI off: GET says disabled, POST 404', async () => {
    const { agent } = await setup({}, baseConfig);
    const got = await agent.get('/api/ai/run');
    expect(got.body).toEqual({ ai_enabled: false, provider: null, model: null, run: null, total_cost_usd: 0 });
    const posted = await agent.post('/api/ai/run').send({});
    expect(posted.status).toBe(404);
    expect(posted.body).toEqual({ error: 'AI analysis is not configured' });
  });

  it('AI on: POST {} is 202, then GET shows the finished run', async () => {
    const { deps, agent } = await setup();
    queuedFor(deps.lensDb, '198.51.100.1');

    const posted = await agent.post('/api/ai/run').send({});
    expect(posted.status).toBe(202);
    expect(posted.body).toMatchObject({ state: 'running', kind: 'queue', total: 1 });

    const res = await finishedRun(agent);
    expect(res.body).toMatchObject({
      ai_enabled: true,
      provider: 'openrouter',
      model: 'test/model',
      total_cost_usd: 0.002,
      run: { state: 'idle', done: 1, closed: 1 },
    });
  });

  it('POST with a request_id runs only that request', async () => {
    const { deps, agent } = await setup();
    queuedFor(deps.lensDb, '198.51.100.1');
    const second = queuedFor(deps.lensDb, '198.51.100.2');

    const posted = await agent.post('/api/ai/run').send({ request_id: second.id });
    expect(posted.status).toBe(202);
    expect(posted.body).toMatchObject({ kind: 'single', request_id: second.id, total: 1 });
    expect((await finishedRun(agent)).body.run).toMatchObject({ done: 1 });
    expect((await agent.get('/api/analysis-requests')).body).toHaveLength(1);
  });

  it('POST twice is 409', async () => {
    const { client, release } = heldClient();
    const { deps, agent } = await setup({ aiClient: client });
    queuedFor(deps.lensDb, '198.51.100.1');

    expect((await agent.post('/api/ai/run').send({})).status).toBe(202);
    const again = await agent.post('/api/ai/run').send({});
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: 'a run is already in progress' });
    release();
    await finishedRun(agent);
  });

  it('POST for an unknown request is 404, for an answered one 409', async () => {
    const { deps, agent } = await setup();
    const unknown = await agent.post('/api/ai/run').send({ request_id: 999 });
    expect(unknown.status).toBe(404);

    const answered = queuedFor(deps.lensDb, '198.51.100.1');
    recordAiVerdict(
      deps.lensDb,
      answered.id,
      { verdict: 'close', risk_level: 'low', summary: 's', reasoning: 'r' },
      't2'
    );
    const res = await agent.post('/api/ai/run').send({ request_id: answered.id });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'request is not pending' });
  });

  it.each([
    { request_id: 1, extra: true },
    { requestId: 1 },
    { request_id: '1' },
    { request_id: 1.5 },
    [],
  ])('POST %j is 400 and starts nothing', async (body) => {
    const { deps, agent } = await setup();
    queuedFor(deps.lensDb, '198.51.100.1');

    expect((await agent.post('/api/ai/run').send(body)).status).toBe(400);
    expect((await agent.get('/api/ai/run')).body.run).toMatchObject({
      state: 'idle',
      kind: null,
    });
  });

  it('the key never appears in any response or log line', async () => {
    const logger: Logger & { errors: unknown[][] } = silentLogger();
    const written = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
    ];
    const { client, release } = heldClient();
    const failing = fakeClient([
      () => {
        throw new Error(`unexpected, with ${KEY}`);
      },
      () => {
        throw new AiError('account', `rejected header Bearer ${KEY}`);
      },
    ]);
    let current = client;
    const { deps, agent } = await setup({
      logger,
      aiClient: {
        provider: client.provider,
        model: client.model,
        complete: (s, u) => current.complete(s, u),
      },
    });
    const first = queuedFor(deps.lensDb, '198.51.100.1');
    queuedFor(deps.lensDb, '198.51.100.2');

    const bodies: string[] = [];
    const keep = (res: { text: string }) => bodies.push(res.text);
    keep(await agent.post('/api/ai/run').send({ request_id: first.id }));
    keep(await agent.post('/api/ai/run').send({}));
    keep(await agent.post('/api/ai/run').send({ request_id: 999 }));
    keep(await agent.post('/api/ai/run').send({ nope: KEY }));
    release();
    await finishedRun(agent);

    current = failing;
    keep(await agent.post('/api/ai/run').send({}));
    const res = await finishedRun(agent);
    expect(res.body.run.first_error).toContain('[redacted]');
    keep(res);
    keep(await agent.post('/api/ai/run').send({ request_id: first.id }));
    keep(await agent.get('/api/queue'));
    const pending = await agent.get('/api/analysis-requests');
    expect(pending.text).toContain('[redacted]');
    keep(pending);

    const logged = JSON.stringify([
      logger.errors.map((args) => args.map(String)),
      written.map((spy) => spy.mock.calls.map((args) => args.map(String))),
    ]);
    expect(logger.errors.length).toBeGreaterThan(0);
    for (const text of [...bodies, logged]) expect(text).not.toContain('sk-or-test');
  });
});

function humanClosed(lensDb: LensDb, address: string) {
  const finding = upsertFinding(lensDb, {
    ...applyTrigger(null, 'new_source_ip', FIRST_SEEN, 'source_ip', address),
    status: 'attention',
  });
  humanClose(lensDb, finding.id as number, 'not_concern', 'my backup host', FIRST_SEEN);
}

const reviewed = () =>
  completion(
    JSON.stringify({
      observations: 'One decision.',
      proposals: [],
      registry_candidates: [],
      summary: 'Nothing to change.',
    }),
    0.001
  );

describe('POST /api/ai/feedback-review', () => {
  it('AI off is 404', async () => {
    const { deps, agent } = await setup({}, baseConfig);
    humanClosed(deps.lensDb, '198.51.100.9');
    const res = await agent.post('/api/ai/feedback-review').send({});
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'AI analysis is not configured' });
  });

  it('no unreviewed rows is 422', async () => {
    const { agent } = await setup();
    const res = await agent.post('/api/ai/feedback-review').send({});
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: 'no feedback to review' });
    expect((await agent.get('/api/ai/run')).body.run).toMatchObject({ kind: null });
  });

  it('is 202, then GET shows the finished review', async () => {
    const { deps, agent } = await setup({ aiClient: fakeClient([reviewed]) });
    humanClosed(deps.lensDb, '198.51.100.9');

    const posted = await agent.post('/api/ai/feedback-review').send({});
    expect(posted.status).toBe(202);
    expect(posted.body).toMatchObject({ state: 'running', kind: 'feedback', total: 1 });

    const res = await finishedRun(agent);
    expect(res.body).toMatchObject({
      total_cost_usd: 0.001,
      run: {
        kind: 'feedback',
        done: 1,
        failed: 0,
        feedback: { rows_sent: 1, proposals_created: 0, proposals_skipped: 0 },
      },
    });
    expect((await agent.post('/api/ai/feedback-review').send({})).status).toBe(422);
  });

  it('is 409 while an analysis run is in progress, and blocks one in turn', async () => {
    const { client, release } = heldClient();
    const { deps, agent } = await setup({ aiClient: client });
    queuedFor(deps.lensDb, '198.51.100.1');
    humanClosed(deps.lensDb, '198.51.100.9');

    expect((await agent.post('/api/ai/run').send({})).status).toBe(202);
    const review = await agent.post('/api/ai/feedback-review').send({});
    expect(review.status).toBe(409);
    expect(review.body).toEqual({ error: 'a run is already in progress' });
    release();
    await finishedRun(agent);
  });

  it('a running review makes POST /api/ai/run 409', async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const client = fakeClient([
      async () => {
        await held;
        return reviewed();
      },
    ]);
    const { deps, agent } = await setup({ aiClient: client });
    queuedFor(deps.lensDb, '198.51.100.1');
    humanClosed(deps.lensDb, '198.51.100.9');

    expect((await agent.post('/api/ai/feedback-review').send({})).status).toBe(202);
    const run = await agent.post('/api/ai/run').send({});
    expect(run.status).toBe(409);
    expect(run.body).toEqual({ error: 'a run is already in progress' });
    const again = await agent.post('/api/ai/feedback-review').send({});
    expect(again.status).toBe(409);
    release();
    await finishedRun(agent);
  });

  it.each([{ limit: 5 }, [[]], { request_id: 1 }])('body %j is 400 and starts nothing', async (body) => {
    const { deps, agent } = await setup();
    humanClosed(deps.lensDb, '198.51.100.9');

    const res = await agent.post('/api/ai/feedback-review').send(body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'body must be {}' });
    expect((await agent.get('/api/ai/run')).body.run).toMatchObject({ kind: null });
  });
});

describe('LiteLLM provider', () => {
  const litellm = {
    provider: 'litellm' as const,
    baseUrl: 'http://litellm.internal:4000',
    apiKey: null,
    model: 'triage',
    timeoutMs: 1000,
  };
  const litellmConfig = { ...baseConfig, ai: litellm };

  // A LiteLLM proxy answering in order; the last reply repeats.
  function proxy(replies: (() => Response)[]) {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      const next = replies.length > 1 ? replies.shift() : replies[0];
      return (next as () => Response)();
    }) as unknown as typeof fetch;
    return { client: createLitellmClient(litellm, fetchImpl), urls };
  }
  const answer = (content: string, cost = '0.0025') => () =>
    new Response(
      JSON.stringify({
        model: 'vendor/answering-model',
        choices: [{ finish_reason: 'stop', message: { content } }],
        usage: { prompt_tokens: 800, completion_tokens: 90 },
      }),
      { status: 200, headers: { 'x-litellm-response-cost': cost } }
    );
  const status = (code: number) => () => new Response('{"error":"nope"}', { status: code });

  it('GET names the provider', async () => {
    const { agent } = await setup({ aiClient: proxy([answer(verdictJson())]).client }, litellmConfig);
    expect((await agent.get('/api/ai/run')).body).toMatchObject({
      ai_enabled: true,
      provider: 'litellm',
      model: 'triage',
    });
  });

  it('a run records litellm:<answering model> and the header cost', async () => {
    const { client, urls } = proxy([answer(verdictJson())]);
    const { deps, agent } = await setup({ aiClient: client }, litellmConfig);
    const request = queuedFor(deps.lensDb, '198.51.100.1');

    expect((await agent.post('/api/ai/run').send({})).status).toBe(202);
    const res = await finishedRun(agent);
    expect(res.body).toMatchObject({ total_cost_usd: 0.0025, run: { done: 1, closed: 1 } });
    expect(urls).toEqual(['http://litellm.internal:4000/chat/completions']);
    expect(getAnalysisRequest(deps.lensDb, request.id)).toMatchObject({
      status: 'answered',
      analyzed_by: 'litellm:vendor/answering-model',
      cost_usd: 0.0025,
      tokens_in: 800,
      tokens_out: 90,
    });
  });

  it('a run with no cost header records 0', async () => {
    const noCost = () =>
      new Response(
        JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: verdictJson() } }] }),
        { status: 200 }
      );
    const { deps, agent } = await setup({ aiClient: proxy([noCost]).client }, litellmConfig);
    const request = queuedFor(deps.lensDb, '198.51.100.1');
    await agent.post('/api/ai/run').send({});
    expect((await finishedRun(agent)).body.run).toMatchObject({ closed: 1, cost_usd: 0 });
    expect(getAnalysisRequest(deps.lensDb, request.id)).toMatchObject({
      analyzed_by: 'litellm:triage',
      cost_usd: 0,
    });
  });

  it.each([400, 401])('HTTP %d stops the run as an account error', async (code) => {
    const { client, urls } = proxy([status(code)]);
    const { deps, agent } = await setup({ aiClient: client }, litellmConfig);
    queuedFor(deps.lensDb, '198.51.100.1');
    queuedFor(deps.lensDb, '198.51.100.2');
    await agent.post('/api/ai/run').send({});
    const res = await finishedRun(agent);
    expect(urls).toHaveLength(1);
    expect(res.body.run.first_error).toBe(`LiteLLM returned HTTP ${code}: {"error":"nope"}`);
  });

  it.each([429, 500])('HTTP %d moves on to the next request', async (code) => {
    const { client, urls } = proxy([status(code), answer(verdictJson())]);
    const { deps, agent } = await setup({ aiClient: client }, litellmConfig);
    queuedFor(deps.lensDb, '198.51.100.1');
    queuedFor(deps.lensDb, '198.51.100.2');
    await agent.post('/api/ai/run').send({});
    const res = await finishedRun(agent);
    expect(urls).toHaveLength(2);
    expect(res.body.run).toMatchObject({ done: 2, failed: 1, closed: 1 });
  });

  it('a key echoed in an error body reaches no response or log line', async () => {
    const secret = 'sk-litellm-echoed-9876543210';
    const keyed = { ...litellm, apiKey: secret };
    const logger: Logger & { errors: unknown[][]; infos: unknown[][] } = silentLogger();
    const fetchImpl = (async () =>
      new Response(`{"error":"bad key ${secret}"}`, { status: 401 })) as unknown as typeof fetch;
    const { deps, agent } = await setup(
      { logger, aiClient: createLitellmClient(keyed, fetchImpl) },
      { ...baseConfig, ai: keyed }
    );
    queuedFor(deps.lensDb, '198.51.100.1');
    await agent.post('/api/ai/run').send({});
    const res = await finishedRun(agent);
    expect(res.body.run.first_error).toContain('[redacted]');
    const texts = [
      res.text,
      (await agent.get('/api/analysis-requests')).text,
      (await agent.get('/api/queue')).text,
      JSON.stringify([logger.errors, logger.infos].map((l) => l.map((a) => a.map(String)))),
    ];
    expect(logger.infos.length).toBeGreaterThan(0);
    for (const text of texts) expect(text).not.toContain(secret);
  });

  it('an answer cut off at the length limit is not retried', async () => {
    const cut = () =>
      new Response(
        JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{' } }] }),
        { status: 200, headers: { 'x-litellm-response-cost': '0.003' } }
      );
    const { client, urls } = proxy([cut]);
    const { deps, agent } = await setup({ aiClient: client }, litellmConfig);
    const request = queuedFor(deps.lensDb, '198.51.100.1');
    await agent.post('/api/ai/run').send({ request_id: request.id });
    expect((await finishedRun(agent)).body.run).toMatchObject({ failed: 1, cost_usd: 0.003 });
    expect(urls).toHaveLength(1);
    expect(getAnalysisRequest(deps.lensDb, request.id)).toMatchObject({
      status: 'pending',
      cost_usd: 0.003,
    });
  });
});
