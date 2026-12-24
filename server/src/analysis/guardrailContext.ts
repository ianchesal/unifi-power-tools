import { getAnalysisRequest } from '../db/analysisRequestsStore.js';
import { countUnblockedIpsAlerts } from '../db/eventQueries.js';
import type { EventsDb } from '../db/eventsDb.js';
import { listHistory } from '../db/findingHistoryStore.js';
import { getFindingById } from '../db/findingsStore.js';
import type { LensDb } from '../db/lensDb.js';
import { activeEntryIds, operatorBackedEntryIds } from '../db/playbookStore.js';
import { sinceLastDecisionStart } from './findings.js';
import type { VerdictContext } from './verdict.js';

// What the guardrails in verdict.ts need to know about one request, shared by
// every path that records an AI verdict. Unblocked alerts are counted from
// sinceLastDecisionStart, the same window as the context bundle's
// since_last_decision, so the guardrail never counts fewer than were shown.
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
        sinceLastDecisionStart(finding, listHistory(lensDb, finding.id as number))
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
