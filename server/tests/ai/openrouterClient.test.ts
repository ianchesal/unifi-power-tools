import { describe, expect, it } from 'vitest';
import {
  classifyHttpError,
  createOpenRouterClient,
  OpenRouterError,
} from '../../src/ai/openrouterClient.js';
import { VERDICT_JSON_SCHEMA } from '../../src/ai/verdictSchema.js';

const KEY = 'sk-or-v1-test-secret-0123456789';
const CFG = { apiKey: KEY, model: 'anthropic/claude-haiku-5.5', timeoutMs: 1000 };
const MODELS_URL = 'https://openrouter.ai/api/v1/models';
const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';

const res = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

const models = (params = ['structured_outputs', 'reasoning'], id = CFG.model) =>
  res(200, { data: [{ id, supported_parameters: params }] });

const OK = {
  model: 'anthropic/claude-haiku-5.5-20260101',
  choices: [{ finish_reason: 'stop', message: { content: '{"verdict":"close"}' } }],
  usage: {
    prompt_tokens: 900,
    completion_tokens: 120,
    prompt_tokens_details: { cached_tokens: 600 },
    cost: 0.0012,
  },
};

type Reply = () => Response | Promise<Response>;

// Replies are consumed in order for completions; the models reply is reusable.
function stub(completions: Reply[], modelList: Reply = () => models()) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url === MODELS_URL) return modelList();
    const next = completions.length > 1 ? completions.shift() : completions[0];
    if (!next) throw new Error('unexpected completion');
    return next();
  }) as unknown as typeof fetch;
  const bodies = () =>
    calls.filter((c) => c.url === CHAT_URL).map((c) => JSON.parse(c.init.body as string));
  return { fetchImpl, calls, bodies };
}

async function failure(promise: Promise<unknown>): Promise<OpenRouterError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(OpenRouterError);
  const error = err as OpenRouterError;
  // Every failure this file produces must be free of the key.
  for (const text of [String(error), error.message, error.stack ?? '', JSON.stringify(error)]) {
    expect(text).not.toContain(KEY);
  }
  expect(error.cause).toBeUndefined();
  return error;
}

const complete = (s: ReturnType<typeof stub>, cfg = CFG) =>
  createOpenRouterClient(cfg, s.fetchImpl).complete('SYSTEM', 'USER');

describe('createOpenRouterClient', () => {
  it('sends the pinned body', async () => {
    const s = stub([() => res(200, OK)]);
    await complete(s);
    const call = s.calls.find((c) => c.url === CHAT_URL);
    expect(call?.init.method).toBe('POST');
    expect(new Headers(call?.init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    expect(new Headers(call?.init.headers).get('content-type')).toBe('application/json');
    expect(call?.init.redirect).toBe('error');
    const [body] = s.bodies();
    expect(body.model).toBe(CFG.model);
    expect(body).not.toHaveProperty('models');
    expect(body.provider).toEqual({ zdr: true, require_parameters: true });
    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'triage_verdict', strict: true, schema: VERDICT_JSON_SCHEMA },
    });
    expect(body.max_tokens).toBe(2500);
    expect(body.messages).toEqual([
      {
        role: 'system',
        content: [{ type: 'text', text: 'SYSTEM', cache_control: { type: 'ephemeral' } }],
      },
      { role: 'user', content: 'USER' },
    ]);
  });

  const REVIEW = { schemaName: 'feedback_review', schema: { type: 'object' }, maxTokens: 4000 };

  it("sends the caller's schema, name and cap", async () => {
    const s = stub([() => res(200, OK)]);
    await createOpenRouterClient(CFG, s.fetchImpl).complete('s', 'u', REVIEW);
    const [body] = s.bodies();
    expect(body.response_format.json_schema).toEqual({
      name: 'feedback_review',
      strict: true,
      schema: { type: 'object' },
    });
    expect(body.max_tokens).toBe(4000);
  });

  it('a cut-off names the cap that was sent', async () => {
    const s = stub([() => res(200, choice({ finish_reason: 'length' }))]);
    const err = await failure(
      createOpenRouterClient(CFG, s.fetchImpl).complete('s', 'u', REVIEW),
    );
    expect(err.message).toMatch(/^OpenRouter stopped at the 4000-token output limit/);
    expect(err.retryable).toBe(false);
  });

  it('exposes the configured model', () => {
    expect(createOpenRouterClient(CFG, stub([]).fetchImpl).model).toBe(CFG.model);
  });

  it('looks up the model once', async () => {
    const s = stub([() => res(200, OK)]);
    const client = createOpenRouterClient(CFG, s.fetchImpl);
    await client.complete('a', 'b');
    await client.complete('a', 'c');
    const lookups = s.calls.filter((c) => c.url === MODELS_URL);
    expect(lookups).toHaveLength(1);
    expect(new Headers(lookups[0].init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    expect(lookups[0].init.signal).toBeInstanceOf(AbortSignal);
  });

  it('retries the lookup after it fails', async () => {
    let n = 0;
    const s = stub([() => res(200, OK)], () => (n++ === 0 ? res(500, 'down') : models()));
    const client = createOpenRouterClient(CFG, s.fetchImpl);
    expect((await failure(client.complete('a', 'b'))).kind).toBe('transient');
    await expect(client.complete('a', 'b')).resolves.toBeDefined();
  });

  it('sends reasoning effort none only when supported', async () => {
    const withIt = stub([() => res(200, OK)]);
    await complete(withIt);
    expect(withIt.bodies()[0].reasoning).toEqual({ effort: 'none' });

    const without = stub([() => res(200, OK)], () => models(['structured_outputs']));
    await complete(without);
    expect(without.bodies()[0]).not.toHaveProperty('reasoning');
  });

  const reasoning400 = () => res(400, { error: { message: 'Reasoning is mandatory' } });

  it('falls back to low effort on a reasoning 400', async () => {
    const s = stub([reasoning400, () => res(200, OK)]);
    const client = createOpenRouterClient(CFG, s.fetchImpl);
    await client.complete('a', 'b');
    await client.complete('a', 'c');
    expect(s.bodies().map((b) => b.reasoning.effort)).toEqual(['none', 'low', 'low']);
  });

  it('gives up as account when low effort is rejected too', async () => {
    const s = stub([reasoning400]);
    const err = await failure(complete(s));
    expect(err.kind).toBe('account');
    expect(err.status).toBe(400);
    expect(s.bodies()).toHaveLength(2);
  });

  it('does not remember low effort when low is rejected too', async () => {
    const s = stub([reasoning400, reasoning400, () => res(200, OK)]);
    const client = createOpenRouterClient(CFG, s.fetchImpl);
    await failure(client.complete('a', 'b'));
    await client.complete('a', 'c');
    expect(s.bodies().map((b) => b.reasoning.effort)).toEqual(['none', 'low', 'none']);
  });

  it('does not remember low effort until a low request is accepted', async () => {
    const s = stub([reasoning400, () => res(429, 'slow down'), () => res(200, OK)]);
    const client = createOpenRouterClient(CFG, s.fetchImpl);
    expect((await failure(client.complete('a', 'b'))).kind).toBe('transient');
    await client.complete('a', 'c');
    expect(s.bodies().map((b) => b.reasoning.effort)).toEqual(['none', 'low', 'none']);
  });

  it('does not retry a 400 that only names the schema property reasoning', async () => {
    const s = stub([() => res(400, "Invalid schema: property 'reasoning' is not supported")]);
    expect((await failure(complete(s))).kind).toBe('account');
    expect(s.bodies()).toHaveLength(1);
  });

  it('does not retry a reasoning 400 when it sent no reasoning', async () => {
    const s = stub([reasoning400], () => models(['structured_outputs']));
    expect((await failure(complete(s))).kind).toBe('account');
    expect(s.bodies()).toHaveLength(1);
  });

  it.each([
    ['lacks structured outputs', () => models(['reasoning'])],
    ['is missing from the list', () => models(['structured_outputs'], 'other/model')],
  ])('fails up front when the model %s', async (_name, list) => {
    const s = stub([() => res(200, OK)], list);
    const err = await failure(complete(s));
    expect(err.kind).toBe('account');
    expect(err.message).toContain(CFG.model);
    expect(s.bodies()).toHaveLength(0);
  });

  const ERRORS: [number, OpenRouterError['kind']][] = [
    [400, 'account'],
    [401, 'account'],
    [402, 'account'],
    [403, 'account'],
    [404, 'account'],
    [408, 'transient'],
    [422, 'account'],
    [429, 'transient'],
    [500, 'transient'],
    [503, 'transient'],
  ];

  it.each(ERRORS)('classifies HTTP %i as %s', async (status, kind) => {
    const echo = () => res(status, `bad key ${KEY} here`);
    for (const s of [stub([echo]), stub([], echo)]) {
      const err = await failure(complete(s));
      expect(err.kind).toBe(kind);
      expect(err.status).toBe(status);
      expect(err.message).toContain('bad key [redacted] here');
    }
    expect(classifyHttpError(status, 'nope')).toBe(kind);
  });

  it('classifies a reasoning 400 as reasoning_effort', () => {
    expect(classifyHttpError(400, 'REASONING cannot be disabled')).toBe('reasoning_effort');
    expect(classifyHttpError(422, 'reasoning is mandatory')).toBe('account');
    expect(classifyHttpError(400, "property 'reasoning' is invalid")).toBe('account');
    for (const word of ['effort', 'mandatory', 'required', 'disabled', 'NONE']) {
      expect(classifyHttpError(400, `Reasoning: ${word}`)).toBe('reasoning_effort');
    }
  });

  it('quotes at most 300 characters, redacting before it cuts', async () => {
    const s = stub([() => res(500, `${'x'.repeat(290)}${KEY}${'y'.repeat(500)}`)]);
    const err = await failure(complete(s));
    expect(err.message).not.toContain(KEY.slice(0, 8));
    expect(err.message).not.toContain('y');
    expect(err.message.length).toBeLessThan(400);
  });

  const choice = (over: Record<string, unknown>) => ({
    ...OK,
    choices: [{ ...OK.choices[0], ...over }],
  });

  it.each([
    ['empty choices', { ...OK, choices: [] }],
    ['finish_reason length', choice({ finish_reason: 'length' })],
    ['finish_reason content_filter', choice({ finish_reason: 'content_filter' })],
    ['finish_reason error', choice({ finish_reason: 'error' })],
    ['an error object', { ...OK, error: { message: `boom ${KEY}` } }],
    ['a refusal', choice({ message: { content: null, refusal: `no ${KEY}` } })],
    ['no content', choice({ message: {} })],
    ['a non-JSON body', `<html>${KEY}</html>`],
    ['a null body', 'null'],
  ])('classifies a 200 with %s as invalid_output', async (_name, body) => {
    const err = await failure(complete(stub([() => res(200, body)])));
    expect(err.kind).toBe('invalid_output');
    expect(err.status).toBe(200);
  });

  it('an invalid_output on a billed 200 carries its usage', async () => {
    const err = await failure(complete(stub([() => res(200, choice({ finish_reason: 'length' }))])));
    expect(err.kind).toBe('invalid_output');
    expect(err.usage).toEqual({ tokens_in: 900, tokens_cached: 600, tokens_out: 120, cost_usd: 0.0012 });
  });

  it('an answer cut off at the token limit is not retryable; other bad output is', async () => {
    const cut = await failure(complete(stub([() => res(200, choice({ finish_reason: 'length' }))])));
    expect(cut.kind).toBe('invalid_output');
    expect(cut.retryable).toBe(false);
    expect(cut.message).toMatch(/^OpenRouter stopped at the 2500-token output limit/);
    const empty = await failure(complete(stub([() => res(200, { ...OK, choices: [] })])));
    expect(empty.retryable).toBe(true);
  });

  it('an invalid_output with no usage in the body carries none', async () => {
    const err = await failure(complete(stub([() => res(200, { choices: [] })])));
    expect(err.usage).toBeUndefined();
  });

  it('treats a malformed model list as transient', async () => {
    const s = stub([() => res(200, OK)], () => res(200, `<html>${KEY}</html>`));
    expect((await failure(complete(s))).kind).toBe('transient');
  });

  // Like real fetch: never settles until the signal aborts.
  const hang = (signal: AbortSignal) =>
    new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });

  it.each(['the lookup', 'the completion'])('treats a timeout on %s as transient', async (where) => {
    const fetchImpl = (async (url: string, init: RequestInit) => {
      if (url === MODELS_URL && where === 'the completion') return models();
      return hang(init.signal as AbortSignal);
    }) as unknown as typeof fetch;
    const client = createOpenRouterClient({ ...CFG, timeoutMs: 10 }, fetchImpl);
    const err = await failure(client.complete('a', 'b'));
    expect(err.kind).toBe('transient');
    expect(err.status).toBeNull();
    expect(err.message).toContain('timed out');
  });

  it('treats a network error as transient without quoting it', async () => {
    // undici quotes a rejected header value, key included, in its message.
    const s = stub([
      () => {
        throw new TypeError(`Bearer ${KEY} is an invalid header value`, {
          cause: { code: 'ECONNRESET' },
        });
      },
    ]);
    const err = await failure(complete(s));
    expect(err.kind).toBe('transient');
    expect(err.status).toBeNull();
    expect(err.message).toContain('ECONNRESET');
  });

  it('treats a body that fails to arrive as transient', async () => {
    const broken = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error(`lost ${KEY}`));
          },
        }),
      );
    expect((await failure(complete(stub([broken])))).kind).toBe('transient');
  });

  it('reads content, model and usage', async () => {
    await expect(complete(stub([() => res(200, OK)]))).resolves.toEqual({
      content: '{"verdict":"close"}',
      model: OK.model,
      usage: { tokens_in: 900, tokens_cached: 600, tokens_out: 120, cost_usd: 0.0012 },
    });
  });

  it('defaults missing usage to zero and model to the configured one', async () => {
    const bare = { choices: OK.choices };
    const done = await complete(stub([() => res(200, bare)]));
    expect(done.model).toBe(CFG.model);
    expect(done.usage).toEqual({ tokens_in: 0, tokens_cached: 0, tokens_out: 0, cost_usd: 0 });
  });
});
