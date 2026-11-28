import type { Finding } from '@/types';

export type FindingView = 'attention' | 'triaging' | 'closed';
export type Tone = 'good' | 'warning' | 'critical' | 'muted';

// An AI verdict stamps last_triaged_at and answered_at with the same time, so
// a later last_triaged_at means a human decided after it (e.g. Handled, then
// This was wrong): the old recommendation is stale.
export function hasCurrentRecommendation(f: Finding): boolean {
  const a = f.latest_analysis;
  if (a?.verdict !== 'attention') return false;
  const humanDecidedAfter = a.answered_at != null && f.last_triaged_at != null && f.last_triaged_at > a.answered_at;
  return !humanDecidedAfter;
}

export function parseCitedEntries(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((n): n is number => typeof n === 'number'))];
  } catch {
    return [];
  }
}

const RISK_TONES: Record<string, Tone> = { low: 'good', medium: 'warning', high: 'critical' };

export function riskTone(risk: string | null): Tone {
  return (risk && RISK_TONES[risk]) || 'muted';
}

// There is no single-finding endpoint: look through the list views, cheapest
// (and likeliest) first.
export async function findFindingById(
  id: number,
  fetchView: (view: FindingView) => Promise<Finding[]>
): Promise<Finding | null> {
  for (const view of ['attention', 'triaging', 'closed'] as const) {
    const hit = (await fetchView(view)).find((f) => f.id === id);
    if (hit) return hit;
  }
  return null;
}
