import { getAnalysisRequest } from '../db/analysisRequestsStore.js';
import { countUnblockedIpsAlerts } from '../db/eventQueries.js';
import type { EventsDb } from '../db/eventsDb.js';
import { getFindingById } from '../db/findingsStore.js';
import type { LensDb } from '../db/lensDb.js';
import { activeEntryIds, operatorBackedEntryIds } from '../db/playbookStore.js';
import { decisionWindowStart } from './findings.js';
import type { VerdictContext } from './verdict.js';

// What the guardrails in verdict.ts need to know about one request, shared by
// every path that records an AI verdict.
//
// Known mismatch: unblocked alerts are counted from decisionWindowStart, but the
// context bundle's since_last_decision (sinceLastDecisionStart in
// mcp/context.ts) starts at first_seen - 24h after internal_source reopens a
// rule close, so the guardrail can count fewer alerts than the analyst was
// shown. Tracked in https://github.com/ianchesal/unifi-power-tools/issues/129.
export function guardrailContextFor(
  deps: { lensDb: LensDb; eventsDb: EventsDb },
  requestId: number
): Omit<VerdictContext, 'isRecheck'> {
  const { lensDb, eventsDb } = deps;
  const request = getAnalysisRequest(lensDb, requestId);
  const finding = request ? getFindingById(lensDb, request.finding_id) : null;
  let unblocked: number | null = null;
  if (finding) {
    try {
      unblocked = countUnblockedIpsAlerts(
        eventsDb,
        finding.entity_type,
        finding.entity_key,
        decisionWindowStart(finding)
      );
    } catch (err) {
      // A failed query is treated as unavailable (the guardrail fails closed).
      console.error('Unblocked IPS alert count failed:', err);
    }
  }
  return {
    unblockedIpsAlertsSinceDecision: unblocked,
    activeEntryIds: activeEntryIds(lensDb),
    operatorBackedEntryIds: operatorBackedEntryIds(lensDb),
  };
}
