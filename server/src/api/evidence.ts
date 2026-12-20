import { computeBaseline, isAnomalous } from '../analysis/baseline.js';
import type { Finding } from '../analysis/findings.js';
import { getAnalysisRequestsForFinding } from '../db/analysisRequestsStore.js';
import {
  type ActivitySummary,
  countUnblockedIpsAlerts,
  type EntityDay,
  entityActivitySummary,
  entityDays,
  entityEventBounds,
} from '../db/eventQueries.js';
import type { EventsDb } from '../db/eventsDb.js';
import type { LensDb } from '../db/lensDb.js';
import type { HomelabRegistry } from '../enrichment/homelabServices.js';

// What the dashboard shows beside a verdict: the finding's last 24h of activity
// before the verdict, measured against its own previous days, and separately
// what has happened since. Recomputed from events, which never change once
// stored, so it matches what was there when the verdict was given.

const DAY_MS = 24 * 60 * 60 * 1000;
const USUAL_DAYS = 14;
const MIN_HISTORY_DAYS = 7;

type MeasurementKey = Exclude<keyof EntityDay, 'day'>;
const KEYS: MeasurementKey[] = [
  'events',
  'unblocked',
  'top_counterpart',
  'counterparts',
  'destinations',
  'ports',
];

export interface Measurement {
  key: MeasurementKey;
  // Who a top_counterpart row is about; null for the other rows.
  subject: string | null;
  value: number;
  usual: { min: number; max: number } | null;
  // Only `high` is a warning: like isAnomalous, a drop never is.
  flag: 'high' | 'above' | 'usual' | 'below' | null;
}

interface Named {
  value: string;
  count: number;
  name: string | null;
}

export interface Evidence {
  at: 'verdict' | 'now';
  window: { since: string; until: string } | null;
  history_days: number;
  measurements: Measurement[];
  top: { counterparts: Named[]; destinations: Named[]; ports: { value: number; count: number }[] };
  since_verdict: {
    since: string;
    total: number;
    unblocked: number;
    top_counterparts: Named[];
  } | null;
  recheck: { before: ActivitySummary; after: ActivitySummary } | null;
  known_client: { name: string; network: string } | null;
}

function measure(
  key: MeasurementKey,
  subject: string | null,
  days: EntityDay[],
  historyDays: number
): Measurement {
  const on = (day: number) => days.find((d) => d.day === day)?.[key] ?? 0;
  const value = on(0);
  if (historyDays < MIN_HISTORY_DAYS) return { key, subject, value, usual: null, flag: null };
  const past = Array.from({ length: historyDays }, (_, i) => on(i + 1));
  const usual = { min: Math.min(...past), max: Math.max(...past) };
  let flag: Measurement['flag'] = 'usual';
  if (value > usual.max) flag = isAnomalous(value, computeBaseline(past)) ? 'high' : 'above';
  else if (value < usual.min) flag = 'below';
  return { key, subject, value, usual, flag };
}

// The parts of the stored AI bundle the dashboard may show. Picked by name, so
// the firewall summary in it is never sent.
function storedParts(context: string): Pick<Evidence, 'recheck' | 'known_client'> {
  try {
    const c = JSON.parse(context) as {
      recheck?: Evidence['recheck'];
      knownClient?: Evidence['known_client'];
    };
    return { recheck: c.recheck ?? null, known_client: c.knownClient ?? null };
  } catch {
    return { recheck: null, known_client: null };
  }
}

export function buildEvidence(
  deps: { lensDb: LensDb; eventsDb: EventsDb; homelabServices: HomelabRegistry },
  finding: Finding,
  nowIso: string
): Evidence {
  const { lensDb, eventsDb, homelabServices } = deps;
  const { entity_type: type, entity_key: key } = finding;
  const named = (rows: { value: string; count: number }[]): Named[] =>
    rows.map((r) => ({ ...r, name: homelabServices[r.value]?.label ?? null }));

  const answered = getAnalysisRequestsForFinding(lensDb, finding.id as number)
    .filter((r) => r.status === 'answered' && r.answered_at !== null)
    .sort((a, b) => (a.answered_at as string).localeCompare(b.answered_at as string) || a.id - b.id)
    .at(-1);
  const verdictAt = finding.status === 'triaging' ? null : (answered?.answered_at ?? null);
  const stored =
    verdictAt && answered ? storedParts(answered.context) : { recheck: null, known_client: null };

  let since_verdict: Evidence['since_verdict'] = null;
  if (verdictAt) {
    const summary = entityActivitySummary(eventsDb, type, key, verdictAt);
    since_verdict = {
      since: verdictAt,
      total: summary.total,
      unblocked: countUnblockedIpsAlerts(eventsDb, type, key, verdictAt),
      top_counterparts: named(summary.top_counterparts),
    };
  }

  const base = {
    at: verdictAt ? ('verdict' as const) : ('now' as const),
    since_verdict,
    ...stored,
  };
  const bounds = entityEventBounds(eventsDb, type, key, verdictAt ?? nowIso);
  if (!bounds) {
    return {
      ...base,
      window: null,
      history_days: 0,
      measurements: [],
      top: { counterparts: [], destinations: [], ports: [] },
    };
  }

  // A finding can wait days for a verdict, so the window ends at its last
  // event rather than at the verdict itself, where it would often be empty.
  const untilMs = Date.parse(bounds.last) + 1;
  const iso = (ms: number) => new Date(ms).toISOString();
  const window = { since: iso(untilMs - DAY_MS), until: iso(untilMs) };
  const historyDays = Math.min(
    USUAL_DAYS,
    Math.max(0, Math.floor((untilMs - DAY_MS - Date.parse(bounds.first)) / DAY_MS))
  );

  const summary = entityActivitySummary(eventsDb, type, key, window.since, window.until);
  const counterparts = named(summary.top_counterparts);
  const top = counterparts[0] ?? null;
  const days = entityDays(
    eventsDb,
    type,
    key,
    iso(untilMs - (USUAL_DAYS + 1) * DAY_MS),
    window.until,
    top?.value ?? null
  );
  return {
    ...base,
    window,
    history_days: historyDays,
    measurements: KEYS.filter((k) => k !== 'top_counterpart' || top !== null).map((k) =>
      measure(k, k === 'top_counterpart' && top ? (top.name ?? top.value) : null, days, historyDays)
    ),
    top: {
      counterparts,
      destinations: named(summary.top_dest_ips),
      ports: summary.top_dest_ports,
    },
    since_verdict,
  };
}
