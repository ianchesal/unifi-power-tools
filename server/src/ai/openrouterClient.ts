import type { AiConfig } from '../config.js';
import {
  classifyStatus,
  count,
  httpError,
  type Json,
  networkError as netError,
  parseJson,
  quoter,
  type ReadOptions,
  readCompletion,
} from './chatHttp.js';
import {
  type AiClient,
  AiError,
  type CallOptions,
  type Completion,
  DEFAULT_OPTIONS,
  type ErrorKind,
  PROVIDER_NAMES,
} from './client.js';

const API = 'https://openrouter.ai/api/v1';
const PROVIDER = PROVIDER_NAMES.openrouter;

type OpenRouterConfig = Pick<
  Extract<AiConfig, { provider: 'openrouter' }>,
  'apiKey' | 'model' | 'timeoutMs'
>;

export function classifyHttpError(status: number, bodyText: string): ErrorKind {
  if (classifyStatus(status) === 'transient') return 'transient';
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

export function createOpenRouterClient(
  cfg: OpenRouterConfig,
  fetchImpl: typeof fetch = fetch
): AiClient {
  let effort: 'none' | 'low' = 'none';
  // Cached for the process; dropped on failure so a later run asks again.
  let lookup: Promise<string[]> | null = null;

  const quote = quoter(cfg.apiKey);
  const networkError = (err: unknown) => netError(PROVIDER, err, cfg.timeoutMs, quote);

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
      throw httpError(PROVIDER, classifyHttpError(status, text), status, text, quote);
    }
    return { status, text };
  }

  async function fetchSupportedParameters(): Promise<string[]> {
    let response: { status: number; text: string };
    try {
      response = await request('/models');
    } catch (err) {
      // There is no effort to lower on a lookup.
      if (err instanceof AiError && err.kind === 'reasoning_effort') {
        throw new AiError('account', err.message, err.status);
      }
      throw err;
    }
    const list = parseJson(response.text)?.data;
    if (!Array.isArray(list)) {
      throw new AiError(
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
      throw new AiError(
        'account',
        `model ${cfg.model} has no structured-output support on OpenRouter`
      );
    }
    return params;
  }

  const read: ReadOptions = {
    provider: PROVIDER,
    model: cfg.model,
    quote,
    cost: (body) => count(body?.usage?.cost),
  };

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
      return readCompletion(read, status, text, opts.maxTokens);
    } catch (err) {
      if (!(err instanceof AiError) || err.kind !== 'reasoning_effort') throw err;
      // A model with mandatory reasoning rejects 'none'.
      if (sent === 'none') return attempt(system, user, opts, 'low');
      throw new AiError('account', err.message, err.status);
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

  return { provider: 'openrouter', model: cfg.model, complete };
}
