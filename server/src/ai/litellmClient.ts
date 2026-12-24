import type { AiConfig } from '../config.js';
import {
  classifyStatus,
  httpError,
  networkError,
  quoter,
  type ReadOptions,
  readCompletion,
} from './chatHttp.js';
import {
  type AiClient,
  type CallOptions,
  type Completion,
  DEFAULT_OPTIONS,
  PROVIDER_NAMES,
} from './client.js';

const PROVIDER = PROVIDER_NAMES.litellm;
// LiteLLM's cost for the call, in USD, as a response header.
const COST_HEADER = 'x-litellm-response-cost';

type LitellmConfig = Pick<
  Extract<AiConfig, { provider: 'litellm' }>,
  'baseUrl' | 'apiKey' | 'model' | 'timeoutMs'
>;

// A missing or unparseable header is "none reported".
export function parseCost(header: string | null): number {
  const cost = Number(header?.trim() || Number.NaN);
  return Number.isFinite(cost) && cost >= 0 ? cost : 0;
}

// An OpenAI-compatible LiteLLM proxy. Unlike the OpenRouter client there is no
// model lookup, no provider routing and no reasoning parameter: the proxy's
// model alias carries all of that.
export function createLitellmClient(cfg: LitellmConfig, fetchImpl: typeof fetch = fetch): AiClient {
  const quote = quoter(cfg.apiKey);
  const url = `${cfg.baseUrl}/chat/completions`;

  async function complete(
    system: string,
    user: string,
    opts: CallOptions = DEFAULT_OPTIONS
  ): Promise<Completion> {
    let status: number;
    let text: string;
    let cost: number;
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          ...(cfg.apiKey && { Authorization: `Bearer ${cfg.apiKey}` }),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: cfg.model,
          response_format: {
            type: 'json_schema',
            json_schema: { name: opts.schemaName, strict: true, schema: opts.schema },
          },
          max_tokens: opts.maxTokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
      status = response.status;
      cost = parseCost(response.headers.get(COST_HEADER));
      text = await response.text();
    } catch (err) {
      throw networkError(PROVIDER, err, cfg.timeoutMs, quote);
    }
    if (status < 200 || status >= 300) {
      throw httpError(PROVIDER, classifyStatus(status), status, text, quote);
    }
    const read: ReadOptions = { provider: PROVIDER, model: cfg.model, quote, cost: () => cost };
    return readCompletion(read, status, text, opts.maxTokens);
  }

  return { provider: 'litellm', model: cfg.model, complete };
}
