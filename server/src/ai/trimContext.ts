import type { AnalysisContext, PriorAnalysis } from '../mcp/context.js';

// What the OpenRouter model is sent: the MCP bundle cut down, wrapped in tags
// that mark it as untrusted data (event text is attacker-influenced).

const MESSAGE_MAX_CHARS = 500;
const TAG = 'untrusted_finding_context';

type TrimmedEvent = Omit<AnalysisContext['recentEvents'][number], 'raw'>;

type TrimmedPriorAnalysis = Pick<
  PriorAnalysis,
  | 'id'
  | 'source'
  | 'verdict'
  | 'risk_level'
  | 'summary'
  | 'recommendation'
  | 'why_now'
  | 'answered_at'
  | 'analyzed_by'
>;

export type TrimmedContext = Omit<
  AnalysisContext,
  | 'firewallSummary'
  | 'previous_automated_attempt'
  | 'knownClient'
  | 'recentEvents'
  | 'prior_analyses'
> & {
  knownClient: { name: string } | null;
  recentEvents: TrimmedEvent[];
  prior_analyses: TrimmedPriorAnalysis[];
};

function trimEvent({ raw: _raw, ...event }: AnalysisContext['recentEvents'][number]): TrimmedEvent {
  const { message } = event;
  if (message === null || message.length <= MESSAGE_MAX_CHARS) return event;
  return { ...event, message: `${message.slice(0, MESSAGE_MAX_CHARS)}…` };
}

function trimPrior(p: PriorAnalysis): TrimmedPriorAnalysis {
  return {
    id: p.id,
    source: p.source,
    verdict: p.verdict,
    risk_level: p.risk_level,
    summary: p.summary,
    recommendation: p.recommendation,
    why_now: p.why_now,
    answered_at: p.answered_at,
    analyzed_by: p.analyzed_by,
  };
}

// Fields are listed, not spread, so a new one on AnalysisContext is a type
// error here rather than something silently sent to a third party.
// previous_automated_attempt stays behind: a rejection message says what to
// change to pass the guardrail.
export function trimForModel(ctx: AnalysisContext): TrimmedContext {
  return {
    finding: ctx.finding,
    history: ctx.history,
    prior_analyses: ctx.prior_analyses.map(trimPrior),
    knownClient: ctx.knownClient ? { name: ctx.knownClient.name } : null,
    recentEvents: ctx.recentEvents.map(trimEvent),
    baselineHistory: ctx.baselineHistory,
    since_last_decision: ctx.since_last_decision,
    recheck: ctx.recheck,
  };
}

// Escaping every '<' keeps the JSON valid and means the data can't close the tag.
export function renderUserMessage(t: TrimmedContext): string {
  const json = JSON.stringify(t).replaceAll('<', '\\u003c');
  return `<${TAG}>\n${json}\n</${TAG}>`;
}
