import type { AiProvider } from '../config.js';
import { VERDICT_JSON_SCHEMA } from './verdictSchema.js';

export const PROVIDER_NAMES: Record<AiProvider, string> = {
  openrouter: 'OpenRouter',
  litellm: 'LiteLLM',
};

// account: nothing will work until the operator fixes something. transient: try
// later. invalid_output: this request's answer is unusable. reasoning_effort is
// handled inside complete() and never thrown.
export type ErrorKind = 'account' | 'transient' | 'invalid_output' | 'reasoning_effort';

export class AiError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly status: number | null = null,
    // Set when the provider billed the call anyway (a 2xx body that carried usage).
    readonly usage?: Completion['usage'],
    // False when asking again can't help: an answer cut off at max_tokens would
    // be cut off again, and billed again.
    readonly retryable = true
  ) {
    super(message);
    this.name = 'AiError';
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
export const DEFAULT_OPTIONS: CallOptions = {
  schemaName: 'triage_verdict',
  schema: VERDICT_JSON_SCHEMA,
  maxTokens: 2500,
};

export interface AiClient {
  provider: AiProvider;
  model: string;
  complete(system: string, user: string, opts?: CallOptions): Promise<Completion>;
}
