import type { Finding } from '../analysis/findings.js';
import { latestAiVerdictAt } from '../db/analysisRequestsStore.js';
import {
  type ActivitySummary,
  entityActivitySummary,
  entityClientCounts,
  entityWindowBounds,
} from '../db/eventQueries.js';
import type { EventsDb } from '../db/eventsDb.js';
import { type FeedbackRow, pendingFeedback } from '../db/findingHistoryStore.js';
import { getFindingById } from '../db/findingsStore.js';
import type { LensDb } from '../db/lensDb.js';
import { listEntries, listProposals, operatorBackedEntryIds } from '../db/playbookStore.js';
import { assembleFeedbackPlaybook } from '../mcp/playbook/assemble.js';

// What a feedback review sends to the model about the operator's decisions.
// This is a privacy boundary: only the fields below leave the server (no event
// message or raw line, no firewall rules, no client networks, no analysis
// bundle). The prompt that explains them is FEEDBACK_INPUT in core.ts.

const TAG = 'untrusted_feedback';
const WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const REJECTED_PROPOSALS_SENT = 50;

export interface FeedbackInput {
  // The rows sent, oldest first; rows whose finding is gone are in `missing`.
  rows: FeedbackRow[];
  system: string;
  user: string;
  sentHistoryIds: Set<number>;
  sentFindingIds: Set<number>;
  // Active entries only: the ids the system prompt lists.
  sentEntryIds: Set<number>;
  // History ids whose finding no longer exists. Not sent, but still to be
  // marked reviewed.
  missing: number[];
}

interface MessageRow {
  history_id: number;
  kind: FeedbackRow['kind'];
  at: string;
  note: string | null;
  finding_id: number;
  entity_type: Finding['entity_type'];
  entity_key: string;
  status: Finding['status'];
  reopened_from: FeedbackRow['reopened_from'];
  triggers: { type: string; active: boolean }[];
  latest_verdict: { summary: string | null; recommended_action: string | null } | null;
  events: ActivitySummary & {
    first: string | null;
    last: string | null;
    top_clients: { name: string | null; mac: string; count: number }[];
  };
}

function messageRow(
  deps: { lensDb: LensDb; eventsDb: EventsDb },
  row: FeedbackRow,
  finding: Finding
): MessageRow {
  // [at - 14d, at): the very close being reviewed resets decisionWindowStart,
  // so the window is anchored on the decision itself.
  const since = new Date(Date.parse(row.at) - WINDOW_MS).toISOString();
  const type = finding.entity_type;
  const key = finding.entity_key;
  const { first, last } = entityWindowBounds(deps.eventsDb, type, key, since, row.at);
  return {
    history_id: row.id,
    kind: row.kind,
    at: row.at,
    note: row.note,
    finding_id: row.finding_id,
    entity_type: type,
    entity_key: key,
    status: finding.status,
    reopened_from: row.reopened_from,
    triggers: finding.triggers.map((t) => ({ type: t.type, active: t.active })),
    latest_verdict: latestAiVerdictAt(deps.lensDb, row.finding_id, row.at),
    events: {
      ...entityActivitySummary(deps.eventsDb, type, key, since, row.at),
      first,
      last,
      top_clients: entityClientCounts(deps.eventsDb, type, key, since, row.at),
    },
  };
}

function existingProposals(db: LensDb) {
  const pick = ({ id, op, entry_id, title, status }: ReturnType<typeof listProposals>[number]) => ({
    id,
    op,
    entry_id,
    title,
    status,
  });
  return [
    ...listProposals(db, { status: 'pending' }).map(pick),
    ...listProposals(db, { status: 'rejected' }).slice(0, REJECTED_PROPOSALS_SENT).map(pick),
  ];
}

// The oldest `limit` unreviewed operator decisions as a system prompt and one
// untrusted user block, or null when there are none. A row whose finding is
// gone is left out of the block and listed in `missing`.
export function buildFeedbackInput(
  deps: { lensDb: LensDb; eventsDb: EventsDb },
  limit: number,
  _nowIso: string
): FeedbackInput | null {
  const pending = pendingFeedback(deps.lensDb, limit);
  if (pending.length === 0) return null;

  const rows: FeedbackRow[] = [];
  const messageRows: MessageRow[] = [];
  const missing: number[] = [];
  for (const row of pending) {
    const finding = getFindingById(deps.lensDb, row.finding_id);
    if (!finding) {
      missing.push(row.id);
      continue;
    }
    rows.push(row);
    messageRows.push(messageRow(deps, row, finding));
  }

  const entries = listEntries(deps.lensDb, { status: 'active' });
  const backed = operatorBackedEntryIds(deps.lensDb);
  const system = assembleFeedbackPlaybook({
    entries,
    defaultEntryIds: new Set(entries.filter((e) => !backed.has(e.id)).map((e) => e.id)),
  });

  const json = JSON.stringify({
    rows: messageRows,
    existing_proposals: existingProposals(deps.lensDb),
  }).replaceAll('<', '\\u003c');

  return {
    rows,
    system,
    user: `<${TAG}>\n${json}\n</${TAG}>`,
    sentHistoryIds: new Set(rows.map((r) => r.id)),
    sentFindingIds: new Set(rows.map((r) => r.finding_id)),
    sentEntryIds: new Set(entries.map((e) => e.id)),
    missing,
  };
}
