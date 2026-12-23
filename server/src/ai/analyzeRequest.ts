import { TransitionError } from '../analysis/findings.js';
import { guardrailContextFor } from '../analysis/guardrailContext.js';
import { applyAiVerdict, VerdictRejectedError } from '../analysis/pipeline.js';
import {
  type AttemptErrorKind,
  addAttemptUsage,
  getAnalysisRequest,
  RequestNotPendingError,
  recordAttemptFailure,
  updateRequestContext,
} from '../db/analysisRequestsStore.js';
import { getFindingById } from '../db/findingsStore.js';
import { createLogger, type Logger } from '../logger.js';
import { type AnalysisDeps, buildAnalysisContext } from '../mcp/context.js';
import { activeSiteEntries, assembleVerdictPlaybook } from '../mcp/playbook/assemble.js';
import { type Completion, type OpenRouterClient, OpenRouterError } from './openrouterClient.js';
import { renderUserMessage, trimForModel } from './trimContext.js';
import { type ParseResult, parseModelVerdict } from './verdictSchema.js';

// One pending request through OpenRouter: context, one call (retried once on
// unusable output, unless the answer was cut off at the token limit), then the same guardrails a Claude Code verdict goes through.

const ERROR_MAX_CHARS = 500;
const MAX_CALLS = 2;

export type Outcome = 'closed' | 'attention' | 'rejected' | 'failed' | 'skipped' | { stop: string };

export type AiDeps = AnalysisDeps & {
  client: OpenRouterClient;
  trustedAdminNames: string[];
  // Removes the API key from text that is about to be stored or shown.
  redact?: (s: string) => string;
  logger?: Logger;
};

// The outcome, and for a failure or a stop the text that was recorded.
export interface AnalysisResult {
  outcome: Outcome;
  error: string | null;
}

// Error text is stored and shown on the dashboard: one line, key-free, bounded.
// Redact before cutting, so a cut can't leave part of the key behind.
export function sanitiser(redact: (s: string) => string) {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  const CONTROL = /[\u0000-\u001f\u007f]/g;
  return (text: string) => redact(text).replace(CONTROL, ' ').slice(0, ERROR_MAX_CHARS);
}

function isPending(deps: AiDeps, requestId: number): boolean {
  return getAnalysisRequest(deps.lensDb, requestId)?.status === 'pending';
}

export async function analyzeRequest(
  deps: AiDeps,
  requestId: number,
  nowIso: () => string
): Promise<Outcome> {
  return (await analyzeRequestDetailed(deps, requestId, nowIso)).outcome;
}

export async function analyzeRequestDetailed(
  deps: AiDeps,
  requestId: number,
  nowIso: () => string
): Promise<AnalysisResult> {
  const { lensDb, client } = deps;
  const logger = deps.logger ?? createLogger('info');
  const sanitise = sanitiser(deps.redact ?? ((s) => s));
  const by = `openrouter:${client.model}`;

  // When the context was built: a rejection is stamped with it, not with the
  // failure time, so an event that arrived during the call (and may be what
  // the guardrail rejected on) still counts as new evidence afterwards.
  let contextBuiltAt: string | undefined;
  const fail = (kind: AttemptErrorKind, message: string): string => {
    const error = sanitise(message);
    const rejectedAt = kind === 'rejected' ? contextBuiltAt : undefined;
    recordAttemptFailure(lensDb, requestId, { at: nowIso(), by, error, kind, rejectedAt });
    return error;
  };
  // A request answered or cancelled while its call ran is skipped, not failed:
  // the failure is of no consequence and nothing is recorded on it.
  const failed = (kind: AttemptErrorKind, message: string): AnalysisResult => {
    if (!isPending(deps, requestId)) return { outcome: 'skipped', error: null };
    const error = fail(kind, message);
    // Rejection text is the guardrail's, already shown on the finding.
    return kind === 'rejected'
      ? { outcome: 'rejected', error: null }
      : { outcome: 'failed', error };
  };

  try {
    const request = getAnalysisRequest(lensDb, requestId);
    if (request?.status !== 'pending') return { outcome: 'skipped', error: null };
    const finding = getFindingById(lensDb, request.finding_id);
    if (!finding) return { outcome: 'skipped', error: null };

    contextBuiltAt = nowIso();
    const context = await buildAnalysisContext(deps, request, finding, contextBuiltAt);
    updateRequestContext(lensDb, requestId, context);
    const entries = activeSiteEntries(lensDb);
    const system = assembleVerdictPlaybook({
      trustedAdminNames: deps.trustedAdminNames,
      entries,
    });
    const user = renderUserMessage(trimForModel(context));
    const sentEntryIds = new Set(entries.map((e) => e.id));

    let completion: Completion | null = null;
    let parsed: ParseResult | null = null;
    for (let call = 1; call <= MAX_CALLS; call++) {
      // Checked right before each call, so a request answered meanwhile costs nothing.
      if (!isPending(deps, requestId)) return { outcome: 'skipped', error: null };
      try {
        completion = await client.complete(system, user);
      } catch (err) {
        // A call can be billed and still fail (a refusal, a cut-off answer).
        if (err instanceof OpenRouterError && err.usage) {
          addAttemptUsage(lensDb, requestId, err.usage);
        }
        if (
          err instanceof OpenRouterError &&
          err.kind === 'invalid_output' &&
          err.retryable &&
          call < MAX_CALLS
        ) {
          continue;
        }
        throw err;
      }
      addAttemptUsage(lensDb, requestId, completion.usage);
      parsed = parseModelVerdict(completion.content, sentEntryIds);
      if (parsed.ok || parsed.kind === 'rejected') break;
    }
    if (!completion || !parsed) throw new Error('no completion after the last call');

    if (!parsed.ok) return failed(parsed.kind, parsed.message);

    applyAiVerdict(
      lensDb,
      requestId,
      { ...parsed.input, analyzed_by: `openrouter:${completion.model}` },
      guardrailContextFor(deps, requestId),
      nowIso()
    );
    return { outcome: parsed.input.verdict === 'close' ? 'closed' : 'attention', error: null };
  } catch (err) {
    if (err instanceof RequestNotPendingError || err instanceof TransitionError) {
      return { outcome: 'skipped', error: null };
    }
    if (err instanceof VerdictRejectedError) return failed('rejected', err.message);
    if (err instanceof OpenRouterError) {
      if (err.kind === 'account') {
        const error = fail('account', err.message);
        return { outcome: { stop: error }, error };
      }
      return failed(err.kind === 'invalid_output' ? 'invalid_output' : 'transient', err.message);
    }
    const message = `unexpected error: ${sanitise(err instanceof Error ? err.message : String(err))}`;
    logger.error(`AI analysis of request ${requestId} failed: ${message}`);
    return failed('transient', message);
  }
}
