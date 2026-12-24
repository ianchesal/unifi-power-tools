import { AiError, type Completion, type ErrorKind } from './client.js';

// What both chat-completions clients share: reading an answer, quoting error
// text, and naming failures after the provider that was called.

const QUOTE_LIMIT = 300;
const BAD_FINISH_REASONS = new Set(['length', 'content_filter', 'error']);

// biome-ignore lint/suspicious/noExplicitAny: untrusted JSON, every read is checked
export type Json = any;

export function parseJson(text: string): Json {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export const count = (value: unknown): number => (typeof value === 'number' ? value : 0);

// 408, 429 and 5xx may pass; anything else needs the operator.
export function classifyStatus(status: number): 'account' | 'transient' {
  return status === 408 || status === 429 || status >= 500 ? 'transient' : 'account';
}

// Redact before cutting, so a cut can't leave part of the key behind.
export function quoter(apiKey: string | null): (text: string) => string {
  return (text) => (apiKey ? text.replaceAll(apiKey, '[redacted]') : text).slice(0, QUOTE_LIMIT);
}

// The underlying error's message is never quoted: fetch puts a rejected header
// value, which here is the key, into it.
export function networkError(
  provider: string,
  err: unknown,
  timeoutMs: number,
  quote: (text: string) => string
): AiError {
  const { name, cause } = (err ?? {}) as { name?: string; cause?: { code?: unknown } };
  if (name === 'TimeoutError') {
    return new AiError('transient', `${provider} timed out after ${timeoutMs} ms`);
  }
  const code = typeof cause?.code === 'string' ? ` (${quote(cause.code)})` : '';
  return new AiError('transient', `${provider} request failed${code}`);
}

export function httpError(
  provider: string,
  kind: ErrorKind,
  status: number,
  text: string,
  quote: (text: string) => string
): AiError {
  return new AiError(kind, `${provider} returned HTTP ${status}: ${quote(text)}`, status);
}

// Tokens from the body's usage; cost as the provider reports it. Undefined when
// the response reported neither.
function readUsage(usage: Json, cost: number): Completion['usage'] | undefined {
  const hasUsage = usage && typeof usage === 'object';
  if (!hasUsage && cost === 0) return undefined;
  return {
    tokens_in: hasUsage ? count(usage.prompt_tokens) : 0,
    tokens_cached: hasUsage ? count(usage.prompt_tokens_details?.cached_tokens) : 0,
    tokens_out: hasUsage ? count(usage.completion_tokens) : 0,
    cost_usd: cost,
  };
}

export interface ReadOptions {
  provider: string;
  // The configured model, for a body that doesn't name the answering one.
  model: string;
  quote: (text: string) => string;
  // The call's cost in USD, from the parsed body (which may be undefined).
  cost: (body: Json) => number;
}

export function readCompletion(
  o: ReadOptions,
  status: number,
  text: string,
  maxTokens: number
): Completion {
  const body = parseJson(text);
  const usage = readUsage(body?.usage, o.cost(body));
  const invalid = (what: string, detail = text, retryable = true) =>
    new AiError(
      'invalid_output',
      `${o.provider} ${what}: ${o.quote(detail)}`,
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
    model: typeof body.model === 'string' ? body.model : o.model,
    usage: usage ?? { tokens_in: 0, tokens_cached: 0, tokens_out: 0, cost_usd: 0 },
  };
}
