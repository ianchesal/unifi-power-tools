import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { applyTrigger, type Finding } from '../../src/analysis/findings.js';
import { createFindingsRouter } from '../../src/api/findings.js';
import {
  createAnalysisRequest,
  recordAiVerdict,
  updateRequestContext,
} from '../../src/db/analysisRequestsStore.js';
import { updateFindingState, upsertFinding } from '../../src/db/findingsStore.js';
import { type LensDb, openLensDb } from '../../src/db/lensDb.js';
import { type EventRowFixture, seededEventsDb } from '../helpers.js';

const DAY = 86_400_000;
const LAST = Date.parse('2026-11-28T07:00:00.000Z');
const VERDICT = '2026-11-30T08:12:00.000Z'; // two days after the last event
const KEY = 'ips_alert|ET POLICY SSH';
const iso = (ms: number) => new Date(ms).toISOString();

const ssh = (ms: number, over: Partial<EventRowFixture> = {}): EventRowFixture => ({
  received_at: iso(ms),
  category: 'ips_alert',
  signature: 'ET POLICY SSH',
  source_ip: '10.0.20.15',
  dest_ip: '198.51.100.24',
  dest_port: 22,
  action: 'blocked',
  ...over,
});

// `perDay[i]` events on the i-th day before the measured window.
const history = (perDay: number[]) =>
  perDay.flatMap((n, i) =>
    Array.from({ length: n }, (_, j) => ssh(LAST - (i + 1) * DAY - (j + 1) * 60_000))
  );

function attention(db: LensDb, opts: { key?: string; context?: object; recheck?: boolean } = {}) {
  const f = upsertFinding(
    db,
    applyTrigger(null, 'anomaly', iso(LAST), 'signature', opts.key ?? KEY)
  ) as Finding & { id: number };
  const req = createAnalysisRequest(db, f.id, iso(LAST), { isRecheck: opts.recheck });
  if (opts.context) updateRequestContext(db, req.id, opts.context);
  recordAiVerdict(
    db,
    req.id,
    { verdict: 'attention', risk_level: 'medium', summary: 's', reasoning: 'r' },
    VERDICT
  );
  updateFindingState(db, f.id, { status: 'attention', last_triaged_at: VERDICT });
  return f.id;
}

function get(db: LensDb, rows: EventRowFixture[], id: number, registry = {}) {
  const app = express();
  app.use('/api', createFindingsRouter(db, seededEventsDb(rows), registry));
  return request(app).get(`/api/findings/${id}/evidence`);
}

const pick = (body: { measurements: { key: string }[] }, key: string) =>
  body.measurements.find((m) => m.key === key);

describe('GET /api/findings/:id/evidence', () => {
  it('404s for an unknown finding', async () => {
    expect((await get(openLensDb(':memory:'), [], 99)).status).toBe(404);
  });

  it('measures the 24h up to the last event before the verdict, against usual days', async () => {
    const db = openLensDb(':memory:');
    const id = attention(db);
    const rows = [
      ...history([3, 4, 5, 4, 3, 4, 5, 4]),
      ...Array.from({ length: 5 }, (_, i) => ssh(LAST - i * 1000)),
      ...Array.from({ length: 15 }, (_, i) =>
        ssh(LAST - i * 1000, { source_ip: '10.0.20.40', dest_ip: '203.0.113.80', action: 'allowed' })
      ),
    ];
    const { body, status } = await get(db, rows, id);
    expect(status).toBe(200);
    expect(body.at).toBe('verdict');
    expect(Date.parse(body.window.until)).toBe(LAST + 1);
    expect(pick(body, 'events')).toEqual({
      key: 'events', subject: null, value: 20, usual: { min: 3, max: 5 }, flag: 'high',
    });
    expect(pick(body, 'unblocked')).toMatchObject({ value: 15, usual: { min: 0, max: 0 }, flag: 'high' });
    expect(pick(body, 'counterparts')).toMatchObject({ value: 2, usual: { min: 1, max: 1 }, flag: 'high' });
    expect(pick(body, 'ports')).toMatchObject({ value: 1, flag: 'usual' });
    expect(body.top.counterparts[0]).toEqual({ value: '10.0.20.40', count: 15, name: null });
  });

  it('never flags a drop, and marks a small rise as above rather than high', async () => {
    const db = openLensDb(':memory:');
    const id = attention(db);
    const usual = [2, 8, 3, 9, 4, 8, 2, 9];
    const low = await get(db, [...history(usual), ssh(LAST)], id);
    expect(pick(low.body, 'events')).toMatchObject({ value: 1, flag: 'below' });
    const rise = await get(
      db,
      [...history(usual), ...Array.from({ length: 10 }, (_, i) => ssh(LAST - i * 1000))],
      id
    );
    expect(pick(rise.body, 'events')).toMatchObject({ value: 10, flag: 'above' });
  });

  it('gives no usual range before 7 days of history, and counts quiet days after that', async () => {
    const db = openLensDb(':memory:');
    const id = attention(db);
    const short = await get(db, [...history([1, 1, 1]), ssh(LAST)], id);
    expect(short.body.history_days).toBeLessThan(7);
    expect(pick(short.body, 'events')).toMatchObject({ value: 1, usual: null, flag: null });
    const quiet = await get(db, [...history([0, 0, 0, 0, 0, 0, 0, 0, 2]), ssh(LAST)], id);
    expect(pick(quiet.body, 'events')).toMatchObject({ usual: { min: 0, max: 0 } });
  });

  it('reports activity since the verdict separately', async () => {
    const db = openLensDb(':memory:');
    const id = attention(db);
    const after = Date.parse(VERDICT) + 60_000;
    const { body } = await get(
      db,
      [ssh(LAST), ssh(after), ssh(after + 1, { action: null })],
      id
    );
    expect(pick(body, 'events')).toMatchObject({ value: 1 });
    expect(body.since_verdict).toMatchObject({ since: VERDICT, total: 2, unblocked: 1 });
  });

  it('measures up to now, with no since section, while a finding is triaging', async () => {
    const db = openLensDb(':memory:');
    const f = upsertFinding(db, applyTrigger(null, 'new_signature', iso(LAST), 'signature', KEY));
    const { body } = await get(db, [ssh(LAST)], f.id as number);
    expect(body).toMatchObject({ at: 'now', since_verdict: null, recheck: null });
    expect(pick(body, 'events')).toMatchObject({ value: 1 });
  });

  it('says so when no events are left to measure', async () => {
    const db = openLensDb(':memory:');
    const { body } = await get(db, [], attention(db));
    expect(body).toMatchObject({ window: null, measurements: [], history_days: 0 });
  });

  it('names registry hosts', async () => {
    const db = openLensDb(':memory:');
    const registry = { '10.0.20.15': { label: 'nas-backup', services: [] } };
    const { body } = await get(db, [ssh(LAST)], attention(db), registry);
    expect(body.top.counterparts[0].name).toBe('nas-backup');
    expect(pick(body, 'top_counterpart')).toMatchObject({ subject: 'nas-backup', value: 1 });
  });

  it('sends the stored recheck comparison but never the firewall summary', async () => {
    const db = openLensDb(':memory:');
    const part = { total: 1, by_action: {}, top_dest_ports: [], top_dest_ips: [], top_counterparts: [] };
    const id = attention(db, {
      recheck: true,
      context: { firewallSummary: 'SECRET-RULES', knownClient: { name: 'nas', network: 'LAN' }, recheck: { before: part, after: { ...part, total: 9 } } },
    });
    const res = await get(db, [ssh(LAST)], id);
    expect(res.body.recheck.after.total).toBe(9);
    expect(res.body.known_client).toEqual({ name: 'nas', network: 'LAN' });
    expect(res.text).not.toContain('SECRET-RULES');
  });

  it('survives a malformed stored context', async () => {
    const db = openLensDb(':memory:');
    const id = attention(db);
    db.conn.prepare("UPDATE analysis_requests SET context = 'not json'").run();
    const res = await get(db, [ssh(LAST)], id);
    expect(res.status).toBe(200);
    expect(res.body.recheck).toBeNull();
  });

  it('measures client findings by MAC', async () => {
    const db = openLensDb(':memory:');
    const mac = '02:00:00:00:00:01';
    const f = upsertFinding(db, applyTrigger(null, 'new_client', iso(LAST), 'client', mac));
    const { body } = await get(
      db,
      [ssh(LAST, { source_ip: null, source_client_mac: mac }), ssh(LAST)],
      f.id as number
    );
    expect(pick(body, 'events')).toMatchObject({ value: 1 });
    expect(body.top.counterparts[0].value).toBe('ET POLICY SSH');
  });
});

describe('GET /api/findings-summary', () => {
  it('includes when the last event arrived', async () => {
    const db = openLensDb(':memory:');
    const app = express();
    app.use('/api', createFindingsRouter(db, seededEventsDb([ssh(LAST - 5), ssh(LAST)])));
    expect((await request(app).get('/api/findings-summary')).body.last_event_at).toBe(iso(LAST));
  });
});
