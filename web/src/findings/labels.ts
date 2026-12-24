import { Activity, Building2, Fingerprint, Globe, type LucideIcon, Monitor, Repeat } from 'lucide-react';
import { hasCurrentRecommendation } from '@/lib/findingLogic';
import type { ClosedBy, Finding, Trigger } from '@/types';

export const CLOSED_BY_LABEL: Record<ClosedBy, string> = { rule: 'Rule', ai: 'AI', human: 'Human', system: 'System' };

export const TRIGGER: Record<Trigger['type'], { label: string; icon: LucideIcon }> = {
  anomaly: { label: 'Anomaly · volume spike', icon: Activity },
  repeat_offender: { label: 'Repeat offender', icon: Repeat },
  new_signature: { label: 'New signature', icon: Fingerprint },
  new_source_ip: { label: 'New source IP', icon: Globe },
  new_client: { label: 'New client', icon: Monitor },
  internal_source: { label: 'Internal source', icon: Building2 },
};

// Standing triggers flip `active`; an active one is emphasised, an inactive
// one of any kind is dimmed.
export const STANDING = new Set<Trigger['type']>(['anomaly', 'repeat_offender']);

export function triggerLabel(t: Trigger): string {
  return TRIGGER[t.type]?.label ?? t.type;
}


// Who gave a verdict or made an attempt: an AI provider's model (openrouter: or
// litellm:) by the last part of its slug, else a Claude Code session (also the
// case before this was recorded).
const PROVIDER_PREFIXES = ['openrouter:', 'litellm:'];

export function analyzerLabel(by: string | null): string {
  if (!by || !PROVIDER_PREFIXES.some((p) => by.startsWith(p))) return 'Claude Code';
  return by.slice(Math.max(by.lastIndexOf('/'), by.indexOf(':')) + 1);
}

export function undecidedTitle(n: number): string {
  return `${n} request${n === 1 ? '' : 's'} the AI couldn't decide: open ${n === 1 ? 'it' : 'them'} or run Claude Code`;
}

// The one-line description of a finding: its current analysis, a closed
// finding's reason, else what triggered it.
export function findingSummary(f: Finding): string {
  if (f.status === 'attention' && !hasCurrentRecommendation(f)) return 'Reopened, no AI recommendation yet';
  if (f.status === 'closed' && f.closed_reason) return f.closed_reason;
  if (f.latest_analysis?.summary) return f.latest_analysis.summary;
  return f.triggers.map(triggerLabel).join(' · ') || '—';
}
