import type { AnalysisContext, PriorAnalysis } from '../mcp/context.js';

// What the AI provider's model is sent: the MCP bundle cut down, wrapped in tags
// that mark it as untrusted data (event text is attacker-influenced).

const MESSAGE_MAX_CHARS = 500;
const TAG = 'untrusted_finding_context';

type ContextEvent = AnalysisContext['recentEvents'][number];

type TrimmedEvent = Pick<
  ContextEvent,
  | 'id'
  | 'received_at'
  | 'category'
  | 'severity'
  | 'source_ip'
  | 'dest_ip'
  | 'dest_port'
  | 'action'
  | 'signature'
  | 'message'
  | 'source_client_name'
  | 'source_client_mac'
  | 'dest_client_name'
  | 'homelab'
>;

// `reasoning` is the stored `recommendation` column, named as the verdict
// prompt's description of the bundle names it.
type TrimmedPriorAnalysis = Pick<
  PriorAnalysis,
  'id' | 'source' | 'verdict' | 'risk_level' | 'summary' | 'why_now' | 'answered_at' | 'analyzed_by'
> & { reasoning: PriorAnalysis['recommendation'] };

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

// Listed, not spread: a new event column (or ClientStoredEvent's extra ones,
// such as dest_client_mac) is not sent unless it is added here. raw is never sent.
function trimEvent(e: ContextEvent): TrimmedEvent {
  const { message } = e;
  return {
    id: e.id,
    received_at: e.received_at,
    category: e.category,
    severity: e.severity,
    source_ip: e.source_ip,
    dest_ip: e.dest_ip,
    dest_port: e.dest_port,
    action: e.action,
    signature: e.signature,
    message:
      message === null || message.length <= MESSAGE_MAX_CHARS
        ? message
        : `${message.slice(0, MESSAGE_MAX_CHARS)}…`,
    source_client_name: e.source_client_name,
    source_client_mac: e.source_client_mac,
    dest_client_name: e.dest_client_name,
    homelab: e.homelab,
  };
}

function trimPrior(p: PriorAnalysis): TrimmedPriorAnalysis {
  return {
    id: p.id,
    source: p.source,
    verdict: p.verdict,
    risk_level: p.risk_level,
    summary: p.summary,
    reasoning: p.recommendation,
    why_now: p.why_now,
    answered_at: p.answered_at,
    analyzed_by: p.analyzed_by,
  };
}

// Fields are listed, not spread, so nothing new is silently sent to a third
// party: a new AnalysisContext field is a type error here, and a new event or
// prior-analysis column is left out by trimEvent and trimPrior.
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
