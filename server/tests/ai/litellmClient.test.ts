import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiError } from '../../src/ai/client.js';
import { createAiClient } from '../../src/ai/createAiClient.js';
import { createLitellmClient, parseCost } from '../../src/ai/litellmClient.js';
import { VERDICT_JSON_SCHEMA } from '../../src/ai/verdictSchema.js';
import { type AiConfig, loadConfig } from '../../src/config.js';

const KEY = 'sk-litellm-test-secret-0123456789';
const CFG = {
  baseUrl: 'http://litellm.internal:4000',
  apiKey: KEY,
  model: 'triage-model',
  timeoutMs: 1000,
};
const CHAT_URL = 'http://litellm.internal:4000/chat/completions';

const OK = {
  model: 'anthropic/claude-haiku-5.5',
  choices: [{ finish_reason: 'stop', message: { content: '{"verdict":"close"}' } }],
  usage: {
    prompt_tokens: 900,
    completion_tokens: 120,
    prompt_tokens_details: { cached_tokens: 600 },
  },
};

const res = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });

const priced = (cost: string, body: unknown = OK) =>
  res(200, body, { 'x-litellm-response-cost': cost });

type Reply = () => Response | Promise<Response>;

function stub(replies: Reply[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = replies.length > 1 ? replies.shift() : replies[0];
    if (!next) throw new Error('unexpected call');
    return next();
  }) as unknown as typeof fetch;
  const bodies = () => calls.map((c) => JSON.parse(c.init.body as string));
  const headers = () => calls.map((c) => c.init.headers as Record<string, string>);
  return { fetchImpl, calls, bodies, headers };
}

async function failure(promise: Promise<unknown>): Promise<AiError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(AiError);
  const error = err as AiError;
  for (const text of [String(error), error.message, error.stack ?? '', JSON.stringify(error)]) {
    expect(text).not.toContain(KEY);
  }
  return error;
}

const call = (s: ReturnType<typeof stub>, cfg = CFG) =>
  createLitellmClient(cfg, s.fetchImpl).complete('SYSTEM', 'USER');

describe('createLitellmClient', () => {
  it('sends one OpenAI-compatible request with no OpenRouter-only fields', async () => {
    const s = stub([() => priced('0.0031')]);
    const completion = await call(s);

    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].url).toBe(CHAT_URL);
    expect(s.calls[0].init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(s.headers()[0]).toEqual({
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
    });
    const [body] = s.bodies();
    expect(body).toEqual({
      model: 'triage-model',
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'triage_verdict', strict: true, schema: VERDICT_JSON_SCHEMA },
      },
      max_tokens: 2500,
      messages: [
        { role: 'system', content: 'SYSTEM' },
        { role: 'user', content: 'USER' },
      ],
    });
    // The verdict schema has a `reasoning` property, so check keys, not text.
    expect(Object.keys(body)).not.toContain('provider');
    expect(Object.keys(body)).not.toContain('reasoning');
    expect(s.calls[0].init.body as string).not.toContain('cache_control');
    expect(completion).toEqual({
      content: '{"verdict":"close"}',
      model: 'anthropic/claude-haiku-5.5',
      usage: { tokens_in: 900, tokens_cached: 600, tokens_out: 120, cost_usd: 0.0031 },
    });
  });

  it('uses the caller schema and token cap', async () => {
    const s = stub([() => priced('0')]);
    const opts = { schemaName: 'feedback_review', schema: { type: 'object' }, maxTokens: 4000 };
    await createLitellmClient(CFG, s.fetchImpl).complete('s', 'u', opts);
    expect(s.bodies()[0]).toMatchObject({
      max_tokens: 4000,
      response_format: { json_schema: { name: 'feedback_review', schema: { type: 'object' } } },
    });
  });

  it('sends no Authorization header without a key', async () => {
    const s = stub([() => priced('0')]);
    await call(s, { ...CFG, apiKey: null });
    expect(s.headers()[0]).toEqual({ 'Content-Type': 'application/json' });
  });

  it('keeps a base URL path', async () => {
    const s = stub([() => priced('0')]);
    await call(s, { ...CFG, baseUrl: 'https://proxy.example/v1' });
    expect(s.calls[0].url).toBe('https://proxy.example/v1/chat/completions');
  });

  it('falls back to the configured model when the body names none', async () => {
    const s = stub([() => priced('0', { ...OK, model: undefined })]);
    expect((await call(s)).model).toBe('triage-model');
    expect(createLitellmClient(CFG, s.fetchImpl)).toMatchObject({
      provider: 'litellm',
      model: 'triage-model',
    });
  });

  it.each([
    ['absent', null, 0],
    ['garbage', 'about a cent', 0],
    ['negative', '-1', 0],
    ['empty', '', 0],
    ['zero', '0', 0],
    ['a price', ' 0.000125 ', 0.000125],
  ])('cost from the header: %s', async (_name, header, expected) => {
    const s = stub([() => (header === null ? res(200, OK) : priced(header))]);
    expect((await call(s)).usage.cost_usd).toBe(expected);
    expect(parseCost(header)).toBe(expected);
  });

  it('a cost header with no usage still counts the cost', async () => {
    const s = stub([() => priced('0.002', { ...OK, usage: undefined })]);
    expect((await call(s)).usage).toEqual({
      tokens_in: 0,
      tokens_cached: 0,
      tokens_out: 0,
      cost_usd: 0.002,
    });
  });

  it.each([
    [400, 'account'],
    [401, 'account'],
    [403, 'account'],
    [404, 'account'],
    [408, 'transient'],
    [429, 'transient'],
    [500, 'transient'],
    [503, 'transient'],
  ] as const)('HTTP %d is %s, named for LiteLLM', async (status, kind) => {
    const err = await failure(call(stub([() => res(status, 'nope')])));
    expect(err.kind).toBe(kind);
    expect(err.status).toBe(status);
    expect(err.message).toBe(`LiteLLM returned HTTP ${status}: nope`);
  });

  it('has no reasoning-effort branch: a reasoning 400 is an account error, sent once', async () => {
    const s = stub([() => res(400, 'reasoning effort none is not supported')]);
    const err = await failure(call(s));
    expect(err.kind).toBe('account');
    expect(s.calls).toHaveLength(1);
  });

  it('redacts the key from an error body before cutting it', async () => {
    const body = `${'x'.repeat(290)}${KEY} invalid key ${KEY}`;
    const err = await failure(call(stub([() => res(401, body)])));
    expect(err.message).toContain('[redacted]');
    expect(err.message).not.toContain(KEY.slice(0, 12));
  });

  it('an answer cut off at max_tokens is not retryable and keeps its cost', async () => {
    const cut = { ...OK, choices: [{ finish_reason: 'length', message: { content: '{' } }] };
    const err = await failure(call(stub([() => priced('0.004', cut)])));
    expect(err).toMatchObject({ kind: 'invalid_output', retryable: false });
    expect(err.message).toMatch(/^LiteLLM stopped at the 2500-token output limit/);
    expect(err.usage?.cost_usd).toBe(0.004);
  });

  it('a refusal is retryable invalid output', async () => {
    const refused = { ...OK, choices: [{ finish_reason: 'stop', message: { refusal: 'no' } }] };
    const err = await failure(call(stub([() => priced('0', refused)])));
    expect(err).toMatchObject({ kind: 'invalid_output', retryable: true });
    expect(err.message).toBe('LiteLLM refused: no');
  });

  it('a network failure is transient and never quotes the underlying message', async () => {
    const s = stub([
      () => {
        throw Object.assign(new TypeError(`invalid header Bearer ${KEY}`), {
          cause: { code: 'ECONNREFUSED' },
        });
      },
    ]);
    const err = await failure(call(s));
    expect(err).toMatchObject({ kind: 'transient' });
    expect(err.message).toBe('LiteLLM request failed (ECONNREFUSED)');
  });

  it('a timeout is transient', async () => {
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })) as unknown as typeof fetch;
    const err = await failure(
      createLitellmClient({ ...CFG, timeoutMs: 10 }, fetchImpl).complete('s', 'u')
    );
    expect(err).toMatchObject({ kind: 'transient', message: 'LiteLLM timed out after 10 ms' });
  });
});

describe('createAiClient', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    for (const k of Object.keys(process.env)) {
      if (k.startsWith('AI_') || k.startsWith('OPENROUTER_')) delete process.env[k];
    }
    process.env.MCP_SECRET = 'mcp-secret';
    process.env.DASHBOARD_PASSWORD = 'dashboard-password';
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  const models = () =>
    res(200, {
      data: [
        {
          id: 'anthropic/claude-haiku-5.5',
          supported_parameters: ['structured_outputs', 'reasoning'],
        },
      ],
    });

  async function requestsFor(cfg: AiConfig) {
    const s = stub([models, () => res(200, { ...OK, usage: { ...OK.usage, cost: 0.001 } })]);
    await createAiClient(cfg, s.fetchImpl).complete('SYSTEM', 'USER');
    return s.calls.map((c) => ({ url: c.url, init: { ...c.init, signal: undefined } }));
  }

  it('picks the LiteLLM client for provider litellm', async () => {
    const s = stub([() => priced('0')]);
    const client = createAiClient({ provider: 'litellm', ...CFG }, s.fetchImpl);
    expect(client.provider).toBe('litellm');
    await client.complete('s', 'u');
    expect(s.calls.map((c) => c.url)).toEqual([CHAT_URL]);
  });

  it('OpenRouter through AI_* and through the deprecated OPENROUTER_* sends identical requests', async () => {
    process.env.AI_PROVIDER = 'openrouter';
    process.env.AI_API_KEY = 'sk-or-same';
    const viaAi = loadConfig().ai;

    delete process.env.AI_PROVIDER;
    delete process.env.AI_API_KEY;
    process.env.OPENROUTER_API_KEY = 'sk-or-same';
    const viaDeprecated = loadConfig().ai;

    expect(viaAi).toEqual(viaDeprecated);
    if (!viaAi || !viaDeprecated) throw new Error('AI not configured');
    const sent = await requestsFor(viaAi);
    expect(sent.map((c) => c.url)).toEqual([
      'https://openrouter.ai/api/v1/models',
      'https://openrouter.ai/api/v1/chat/completions',
    ]);
    expect(await requestsFor(viaDeprecated)).toEqual(sent);
  });
});
