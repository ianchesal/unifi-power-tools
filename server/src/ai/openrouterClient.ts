import type { AiConfig } from '../config.js';
import { VERDICT_JSON_SCHEMA } from './verdictSchema.js';

const API = 'https://openrouter.ai/api/v1';
const QUOTE_LIMIT = 300;
const BAD_FINISH_REASONS = new Set(['length', 'content_filter', 'error']);

// account: nothing will work until the operator fixes something. transient: try
// later. invalid_output: this request's answer is unusable. reasoning_effort is
// handled inside complete() and never thrown.
type ErrorKind = 'account' | 'transient' | 'invalid_output' | 'reasoning_effort';

export class OpenRouterError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly status: number | null = null,
    // Set when OpenRouter billed the call anyway (a 2xx body that carried usage).
    readonly usage?: Completion['usage'],
    // False when asking again can't help: an answer cut off at max_tokens would
    // be cut off again, and billed again.
    readonly retryable = true
  ) {
    super(message);
    this.name = 'OpenRouterError';
  }
}

export interface Completion {
  content: string;
  model: string;
  usage: { tokens_in: number; tokens_cached: number; tokens_out: number; cost_usd: number };
}

export interface CallOptions {
  schemaName: string;
  schema: object;
  maxTokens: number;
}

// The analysis verdict. 2500 is room for the longest answer the schema allows
// (reasoning alone is up to 4000 characters), so a cut-off answer means a
// runaway model, not a tight cap.
const DEFAULT_OPTIONS: CallOptions = {
  schemaName: 'triage_verdict',
  schema: VERDICT_JSON_SCHEMA,
  maxTokens: 2500,
};

export interface OpenRouterClient {
  model: string;
  complete(system: string, user: string, opts?: CallOptions): Promise<Completion>;
}

export function classifyHttpError(status: number, bodyText: string): ErrorKind {
  if (status === 408 || status === 429 || status >= 500) return 'transient';
  // 'reasoning' alone isn't enough: our verdict schema has a property of that name.
  if (
    status === 400 &&
    /reasoning/i.test(bodyText) &&
    /effort|mandatory|required|disabled|none/i.test(bodyText)
  ) {
    return 'reasoning_effort';
  }
  return 'account';
}

// biome-ignore lint/suspicious/noExplicitAny: untrusted JSON, every read is checked
type Json = any;

function parseJson(text: string): Json {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const count = (value: unknown): number => (typeof value === 'number' ? value : 0);

function readUsage(usage: Json): Completion['usage'] | undefined {
  if (!usage || typeof usage !== 'object') return undefined;
  return {
    tokens_in: count(usage.prompt_tokens),
    tokens_cached: count(usage.prompt_tokens_details?.cached_tokens),
    tokens_out: count(usage.completion_tokens),
    cost_usd: count(usage.cost),
  };
}

export function createOpenRouterClient(
  cfg: AiConfig,
  fetchImpl: typeof fetch = fetch
): OpenRouterClient {
  let effort: 'none' | 'low' = 'none';
  // Cached for the process; dropped on failure so a later run asks again.
  let lookup: Promise<string[]> | null = null;

  // Redact before cutting, so a cut can't leave part of the key behind.
  const quote = (text: string) => text.replaceAll(cfg.apiKey, '[redacted]').slice(0, QUOTE_LIMIT);

  // The underlying error's message is never quoted: fetch puts a rejected header
  // value, which here is the key, into it.
  function networkError(err: unknown): OpenRouterError {
    const { name, cause } = (err ?? {}) as { name?: string; cause?: { code?: unknown } };
    if (name === 'TimeoutError') {
      return new OpenRouterError('transient', `OpenRouter timed out after ${cfg.timeoutMs} ms`);
    }
    const code = typeof cause?.code === 'string' ? ` (${quote(cause.code)})` : '';
    return new OpenRouterError('transient', `OpenRouter request failed${code}`);
  }

  async function request(path: string, body?: object): Promise<{ status: number; text: string }> {
    let status: number;
    let text: string;
    try {
      const response = await fetchImpl(`${API}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          ...(body && { 'Content-Type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
      status = response.status;
      text = await response.text();
    } catch (err) {
      throw networkError(err);
    }
    if (status < 200 || status >= 300) {
      throw new OpenRouterError(
        classifyHttpError(status, text),
        `OpenRouter returned HTTP ${status}: ${quote(text)}`,
        status
      );
    }
    return { status, text };
  }

  async function fetchSupportedParameters(): Promise<string[]> {
    let response: { status: number; text: string };
    try {
      response = await request('/models');
    } catch (err) {
      // There is no effort to lower on a lookup.
      if (err instanceof OpenRouterError && err.kind === 'reasoning_effort') {
        throw new OpenRouterError('account', err.message, err.status);
      }
      throw err;
    }
    const list = parseJson(response.text)?.data;
    if (!Array.isArray(list)) {
      throw new OpenRouterError(
        'transient',
        `OpenRouter returned no model list: ${quote(response.text)}`,
        response.status
      );
    }
    const params = list.find((m: Json) => m?.id === cfg.model)?.supported_parameters;
    return Array.isArray(params) ? params : [];
  }

  async function supportedParameters(): Promise<string[]> {
    lookup ??= fetchSupportedParameters().catch((err) => {
      lookup = null;
      throw err;
    });
    const params = await lookup;
    if (!params.includes('structured_outputs')) {
      throw new OpenRouterError(
        'account',
        `model ${cfg.model} has no structured-output support on OpenRouter`
      );
    }
    return params;
  }

  function readCompletion(status: number, text: string, maxTokens: number): Completion {
    const body = parseJson(text);
    const usage = readUsage(body?.usage);
    const invalid = (what: string, detail = text, retryable = true) =>
      new OpenRouterError(
        'invalid_output',
        `OpenRouter ${what}: ${quote(detail)}`,
        status,
        usage,
        retryable
      );
    if (body?.error) throw invalid('answered with an error');
    const choice = body?.choices?.[0];
    if (!choice) throw invalid('returned no choices');
    if (choice.finish_reason === 'length') {
      throw invalid(`stopped at the ${maxTokens}-token output limit`, text, false);
    }
    if (BAD_FINISH_REASONS.has(choice.finish_reason)) {
      throw invalid(`stopped with finish_reason ${choice.finish_reason}`);
    }
    if (choice.message?.refusal) throw invalid('refused', String(choice.message.refusal));
    const content = choice.message?.content;
    if (typeof content !== 'string' || !content) throw invalid('returned no content');
    return {
      content,
      model: typeof body.model === 'string' ? body.model : cfg.model,
      usage: usage ?? { tokens_in: 0, tokens_cached: 0, tokens_out: 0, cost_usd: 0 },
    };
  }

  async function attempt(
    system: string,
    user: string,
    opts: CallOptions,
    sent: 'none' | 'low' | null
  ): Promise<Completion> {
    try {
      const { status, text } = await request('/chat/completions', {
        model: cfg.model,
        provider: { zdr: true, require_parameters: true },
        response_format: {
          type: 'json_schema',
          json_schema: { name: opts.schemaName, strict: true, schema: opts.schema },
        },
        ...(sent && { reasoning: { effort: sent } }),
        max_tokens: opts.maxTokens,
        messages: [
          {
            role: 'system',
            content: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          },
          { role: 'user', content: user },
        ],
      });
      // Remembered only once accepted: 'low' bills reasoning on every call.
      if (sent === 'low') effort = 'low';
      return readCompletion(status, text, opts.maxTokens);
    } catch (err) {
      if (!(err instanceof OpenRouterError) || err.kind !== 'reasoning_effort') throw err;
      // A model with mandatory reasoning rejects 'none'.
      if (sent === 'none') return attempt(system, user, opts, 'low');
      throw new OpenRouterError('account', err.message, err.status);
    }
  }

  async function complete(
    system: string,
    user: string,
    opts: CallOptions = DEFAULT_OPTIONS
  ): Promise<Completion> {
    const params = await supportedParameters();
    return attempt(system, user, opts, params.includes('reasoning') ? effort : null);
  }

  return { model: cfg.model, complete };
}
