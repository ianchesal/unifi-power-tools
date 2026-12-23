import { describe, expect, it, vi } from 'vitest';
import { applyTrigger } from '../../src/analysis/findings.js';
import { guardrailContextFor } from '../../src/analysis/guardrailContext.js';
import { queueForAnalysis } from '../../src/analysis/pipeline.js';
import { upsertFinding } from '../../src/db/findingsStore.js';
import type { EventsDb } from '../../src/db/eventsDb.js';
import { type LensDb, openLensDb } from '../../src/db/lensDb.js';
import { humanChange } from '../../src/db/playbookStore.js';
import { PLAYBOOK_DEFAULTS } from '../../src/mcp/playbook/defaults.js';
import { seedPlaybookDefaults } from '../../src/mcp/playbook/seed.js';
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
