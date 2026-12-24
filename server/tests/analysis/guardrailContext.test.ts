import { describe, expect, it, vi } from 'vitest';
import { applyTrigger, type Finding } from '../../src/analysis/findings.js';
import { guardrailContextFor } from '../../src/analysis/guardrailContext.js';
import {
  applyAiVerdict,
  closeByRule,
  queueForAnalysis,
  recheckRequeue,
} from '../../src/analysis/pipeline.js';
import {
  type AnalysisRequestRow,
  getAnalysisRequest,
  getPendingRequestForFinding,
} from '../../src/db/analysisRequestsStore.js';
import { addHistory } from '../../src/db/findingHistoryStore.js';
import { upsertFinding } from '../../src/db/findingsStore.js';
import type { EventsDb } from '../../src/db/eventsDb.js';
import { type LensDb, openLensDb } from '../../src/db/lensDb.js';
import { humanChange } from '../../src/db/playbookStore.js';
import { PLAYBOOK_DEFAULTS } from '../../src/mcp/playbook/defaults.js';
import { seedPlaybookDefaults } from '../../src/mcp/playbook/seed.js';
import { type AnalysisDeps, buildAnalysisContext } from '../../src/mcp/context.js';
import { seededEventsDb } from '../helpers.js';

const IP = '198.51.100.4';
const FIRST_SEEN = '2026-06-20T12:00:00.000Z';

function queued(lensDb: LensDb) {
  const finding = upsertFinding(
    lensDb,
    applyTrigger(null, 'new_source_ip', FIRST_SEEN, 'source_ip', IP)
  );
  return queueForAnalysis(lensDb, finding, FIRST_SEEN);
}

const alert = (received_at: string, action: string) => ({
  received_at,
  category: 'ips_alert',
  signature: 'S',
  source_ip: IP,
  action,
});

describe('guardrailContextFor', () => {
  it('counts unblocked IPS alerts since the decision window', () => {
    const lensDb = openLensDb(':memory:');
    const eventsDb = seededEventsDb([
      // Older than the never-decided lookback (first_seen - 14d).
      alert('2026-06-01T12:00:00.000Z', 'allowed'),
      alert('2026-06-10T12:00:00.000Z', 'allowed'),
      alert('2026-06-20T11:00:00.000Z', 'allowed'),
      alert('2026-06-20T11:30:00.000Z', 'blocked'),
    ]);
    const request = queued(lensDb);

    const ctx = guardrailContextFor({ lensDb, eventsDb }, request.id);

    expect(ctx.unblockedIpsAlertsSinceDecision).toBe(2);
  });

  it('null when the events query throws', () => {
    const lensDb = openLensDb(':memory:');
    const eventsDb = {
      conn: {
        prepare: () => {
          throw new Error('disk I/O error');
        },
      },
    } as unknown as EventsDb;
    const request = queued(lensDb);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const ctx = guardrailContextFor({ lensDb, eventsDb }, request.id);

    expect(ctx.unblockedIpsAlertsSinceDecision).toBeNull();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('null for an unknown request', () => {
    const lensDb = openLensDb(':memory:');
    const eventsDb = seededEventsDb([]);

    const ctx = guardrailContextFor({ lensDb, eventsDb }, 999);

    expect(ctx.unblockedIpsAlertsSinceDecision).toBeNull();
  });

  it('includes active and operator-backed ids', () => {
    const lensDb = openLensDb(':memory:');
    seedPlaybookDefaults(lensDb, PLAYBOOK_DEFAULTS, FIRST_SEEN);
    const { entry } = humanChange(
      lensDb,
      { op: 'add', title: 'NAS egress', body: 'The NAS talks to its backup host.' },
      FIRST_SEEN
    );
    const request = queued(lensDb);

    const ctx = guardrailContextFor({ lensDb, eventsDb: seededEventsDb([]) }, request.id);

    expect(ctx.activeEntryIds.size).toBeGreaterThan(1);
    expect(ctx.activeEntryIds.has(entry.id)).toBe(true);
    expect([...ctx.operatorBackedEntryIds]).toEqual([entry.id]);
  });
});

// The backfill path from issue 129: a finding the hourly run left triaging is
// closed by a rule days later (last_triaged_at = the backfill run time, after
// an unblocked alert), then a widened LAN_CIDRS adds internal_source and
// reopens it. The analyst is shown alerts from first_seen - 24h onward.
const INTERNAL_IP = '10.0.30.5';
const BACKFILL_AT = '2026-06-23T12:00:00.000Z';
const REOPEN_AT = '2026-06-24T12:00:00.000Z';
const LATER = '2026-06-24T13:00:00.000Z';

function internalAlert(received_at: string, action: string) {
  return { ...alert(received_at, action), source_ip: INTERNAL_IP };
}

function reopenedAfterBackfillClose(lensDb: LensDb): { finding: Finding; request: AnalysisRequestRow } {
  const created = upsertFinding(
    lensDb,
    applyTrigger(null, 'new_source_ip', FIRST_SEEN, 'source_ip', INTERNAL_IP)
  );
  addHistory(lensDb, {
    finding_id: created.id as number,
    at: FIRST_SEEN,
    kind: 'created',
    actor: 'system',
    summary: 'Created',
  });
  queueForAnalysis(lensDb, created, FIRST_SEEN);
  const closed = closeByRule(
    lensDb,
    created,
    { rule: 'reputation_blocklist', verdict: { recommendation: 'Blocked.', riskLevel: 'low' } },
    BACKFILL_AT
  );
  const reopened = upsertFinding(
    lensDb,
    applyTrigger(closed, 'internal_source', REOPEN_AT, 'source_ip', INTERNAL_IP)
  );
  expect(reopened.status).toBe('triaging');
  addHistory(lensDb, {
    finding_id: reopened.id as number,
    at: REOPEN_AT,
    kind: 'trigger_added',
    actor: 'system',
    summary: 'Trigger added: internal_source; reopened for triage',
  });
  const request = queueForAnalysis(lensDb, reopened, REOPEN_AT);
  return { finding: reopened, request };
}

const reopenEvents = () =>
  seededEventsDb([
    // Before first_seen - 24h: outside both windows.
    internalAlert('2026-06-19T06:00:00.000Z', 'allowed'),
    // In the creation window the backfill checked: blocked.
    internalAlert('2026-06-20T06:00:00.000Z', 'blocked'),
    // Two days after first_seen, before the backfill's last_triaged_at.
    internalAlert('2026-06-22T12:00:00.000Z', 'allowed'),
  ]);

const stubEnricher = {
  resolveClient: async () => null,
  getFirewallSummary: async () => null,
};

async function bundleCount(
  lensDb: LensDb,
  eventsDb: EventsDb,
  request: AnalysisRequestRow,
  finding: Finding
): Promise<number | undefined> {
  const deps: AnalysisDeps = { lensDb, eventsDb, enricher: stubEnricher, homelabServices: {} };
  const ctx = await buildAnalysisContext(deps, request, finding, LATER);
  return ctx.since_last_decision?.unblocked_ips_alerts;
}

describe('guardrailContextFor after internal_source reopens a rule close', () => {
  it('counts unblocked alerts from first_seen - 24h, not last_triaged_at', () => {
    const lensDb = openLensDb(':memory:');
    const eventsDb = reopenEvents();
    const { finding, request } = reopenedAfterBackfillClose(lensDb);
    expect(finding.last_triaged_at).toBe(BACKFILL_AT);

    const ctx = guardrailContextFor({ lensDb, eventsDb }, request.id);

    expect(ctx.unblockedIpsAlertsSinceDecision).toBe(1);
  });

  it('rejects an uncited close and leaves the request pending', () => {
    const lensDb = openLensDb(':memory:');
    const eventsDb = reopenEvents();
    const { request } = reopenedAfterBackfillClose(lensDb);
    const ctx = guardrailContextFor({ lensDb, eventsDb }, request.id);

    expect(() =>
      applyAiVerdict(
        lensDb,
        request.id,
        { verdict: 'close', risk_level: 'low', summary: 'Fine.', reasoning: 'Looks fine.' },
        ctx,
        LATER
      )
    ).toThrow();
    expect(getAnalysisRequest(lensDb, request.id)?.status).toBe('pending');
  });
});

describe('guardrailContextFor matches the context bundle', () => {
  it('after internal_source reopens a rule close', async () => {
    const lensDb = openLensDb(':memory:');
    const eventsDb = reopenEvents();
    const { finding, request } = reopenedAfterBackfillClose(lensDb);

    const guardrail = guardrailContextFor({ lensDb, eventsDb }, request.id);

    expect(guardrail.unblockedIpsAlertsSinceDecision).toBe(
      await bundleCount(lensDb, eventsDb, request, finding)
    );
  });

  it('for a never-decided finding', async () => {
    const lensDb = openLensDb(':memory:');
    const eventsDb = seededEventsDb([
      alert('2026-06-01T12:00:00.000Z', 'allowed'),
      alert('2026-06-10T12:00:00.000Z', 'allowed'),
      alert('2026-06-20T11:00:00.000Z', 'allowed'),
    ]);
    const request = queued(lensDb);
    const finding = upsertFinding(
      lensDb,
      applyTrigger(null, 'new_source_ip', FIRST_SEEN, 'source_ip', IP)
    );

    const guardrail = guardrailContextFor({ lensDb, eventsDb }, request.id);

    expect(guardrail.unblockedIpsAlertsSinceDecision).toBe(2);
    expect(guardrail.unblockedIpsAlertsSinceDecision).toBe(
      await bundleCount(lensDb, eventsDb, request, finding)
    );
  });

  it('for a decided-then-requeued finding', async () => {
    const lensDb = openLensDb(':memory:');
    const eventsDb = seededEventsDb([
      // Before the AI close: not counted.
      alert('2026-06-20T11:00:00.000Z', 'allowed'),
      // After it.
      alert('2026-06-22T12:00:00.000Z', 'allowed'),
      alert('2026-06-22T13:00:00.000Z', 'blocked'),
    ]);
    const first = queued(lensDb);
    const { finding: closed } = applyAiVerdict(
      lensDb,
      first.id,
      { verdict: 'close', risk_level: 'low', summary: 'Fine.', reasoning: 'Looks fine.' },
      { unblockedIpsAlertsSinceDecision: 0, activeEntryIds: new Set(), operatorBackedEntryIds: new Set() },
      '2026-06-21T12:00:00.000Z'
    );
    const finding = recheckRequeue(lensDb, closed, '2026-06-23T12:00:00.000Z');
    const request = getPendingRequestForFinding(lensDb, finding.id as number) as AnalysisRequestRow;

    const guardrail = guardrailContextFor({ lensDb, eventsDb }, request.id);

    expect(guardrail.unblockedIpsAlertsSinceDecision).toBe(1);
    expect(guardrail.unblockedIpsAlertsSinceDecision).toBe(
      await bundleCount(lensDb, eventsDb, request, finding)
    );
  });
});
