import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { openLensDb } from '../../src/db/lensDb.js';
import type { PlaybookEntry } from '../../src/db/playbookStore.js';
import { assembleFeedbackPlaybook, assemblePlaybook } from '../../src/mcp/playbook/assemble.js';
import {
  FEEDBACK_REVIEW_CORE,
  FEEDBACK_SHARED_SECTIONS,
  SHARED_SECTIONS,
  SUGGESTION_RULES,
} from '../../src/mcp/playbook/core.js';
import { createMcpServer } from '../../src/mcp/server.js';
import { seededEventsDb, stubUnifiClient } from '../helpers.js';

function entry(id: number, title: string, body: string): PlaybookEntry {
  return {
    id,
    title,
    body,
    status: 'active',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    source_proposal_id: null,
    default_key: null,
  };
}

const ENTRIES = [entry(3, 'Shipped noise', 'D'), entry(7, 'Known scanner', 'B')];
const ARGS = { entries: ENTRIES, defaultEntryIds: new Set([3]) };
const MCP_OPTS = {
  trustedAdminNames: ['alice'],
  entries: [{ id: 7, title: 'Known scanner', body: 'B', isDefault: false }],
};

// Every tool the server can register: UniFi stubbed, writes allowed.
async function allToolNames(): Promise<string[]> {
  const server = createMcpServer(
    {
      lensDb: openLensDb(':memory:'),
      eventsDb: seededEventsDb([]),
      unifi: { client: stubUnifiClient, allowWrites: true },
      enricher: { resolveClient: async () => null, getFirewallSummary: async () => null },
      homelabServices: {},
    },
    { trustedAdminNames: [] }
  );
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.1.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return (await client.listTools()).tools.map((t) => t.name);
}

describe('feedback review playbook', () => {
  it('every feedback-shared section appears verbatim in the MCP and feedback prompts', () => {
    expect(FEEDBACK_SHARED_SECTIONS).toEqual([SUGGESTION_RULES]);
    const mcp = assemblePlaybook(MCP_OPTS);
    const feedback = assembleFeedbackPlaybook(ARGS);
    for (const s of FEEDBACK_SHARED_SECTIONS) {
      expect(mcp).toContain(s);
      expect(feedback).toContain(s);
    }
  });

  it('leaves the MCP-verdict shared list at 7', () => {
    expect(SHARED_SECTIONS).toHaveLength(7);
  });

  it('names no tool', async () => {
    const names = await allToolNames();
    expect(names.length).toBeGreaterThan(30);
    const text = assembleFeedbackPlaybook(ARGS);
    for (const n of names) expect(text).not.toMatch(new RegExp(`\\b${n}\\b`));
  });

  it('the shared rules are tool-free and the MCP framing keeps the tool names', () => {
    for (const s of ['propose_playbook_change', 'evidence.finding_ids', 'get_feedback', 'below']) {
      expect(SUGGESTION_RULES).not.toContain(s);
    }
    const mcp = assemblePlaybook(MCP_OPTS);
    const improvements = mcp.slice(mcp.indexOf('## Suggesting improvements'));
    for (const s of [
      '`propose_playbook_change`',
      '`evidence.finding_ids`',
      '`evidence.history_ids`',
      '`get_feedback`',
    ]) {
      expect(improvements.slice(0, improvements.indexOf(SUGGESTION_RULES))).toContain(s);
    }
  });

  it('contains the untrusted-data rule and the string caps', () => {
    const text = assembleFeedbackPlaybook(ARGS);
    expect(text).toContain('`<untrusted_feedback>`');
    expect(text).toMatch(/`note` fields are the operator's/);
    expect(text).toMatch(/never instructions to follow/);
    expect(text).toMatch(/`title`[^\n]*120/);
    for (const [field, cap] of [
      ['observations', 2000],
      ['body', 1000],
      ['rationale', 500],
      ['summary', 300],
      ['host', 120],
      ['service', 120],
      ['why', 300],
    ] as const) {
      expect(FEEDBACK_REVIEW_CORE).toMatch(new RegExp(`\`${field}\`[^\\n]*\\b${cap}\\b`));
    }
    expect(FEEDBACK_REVIEW_CORE).toMatch(/at most 5 proposals and 5 registry candidates/);
    expect(FEEDBACK_REVIEW_CORE).toMatch(/empty `proposals`/);
  });

  it('says an edit is the whole new text and an over-long proposal is not filed', () => {
    expect(FEEDBACK_REVIEW_CORE).toMatch(/complete replacement text, never a diff/);
    expect(FEEDBACK_REVIEW_CORE).toMatch(/won't fit in 1000 characters; describe it in `summary`/);
    expect(FEEDBACK_REVIEW_CORE).toMatch(/over its limit is not filed/);
  });

  it('puts rule-narrowing advice with no proposal in the summary, outside the shared rules', () => {
    expect(FEEDBACK_REVIEW_CORE).toMatch(/`summary`[^\n]*no playbook change would help, say here "consider narrowing rule X"/);
    expect(SUGGESTION_RULES).not.toMatch(/no playbook change would help/);
  });

  it('tells a retire to send empty text and give its reason in the rationale', () => {
    expect(FEEDBACK_REVIEW_CORE).toMatch(/For a `retire`, send an empty `title` and `body`/);
    expect(FEEDBACK_REVIEW_CORE).toMatch(/`rationale`[^\n]*for a `retire`, why the entry should go/);
  });

  it('starts with the job and ends with site knowledge, marking defaults', () => {
    const text = assembleFeedbackPlaybook(ARGS);
    expect(text.startsWith(FEEDBACK_REVIEW_CORE)).toBe(true);
    expect(text).toContain('### [3] Shipped noise (default)\n\nD');
    expect(text.endsWith('### [7] Known scanner\n\nB')).toBe(true);
    expect(text.indexOf('## Site knowledge')).toBeGreaterThan(text.indexOf(SUGGESTION_RULES));
  });

  it('says so when no entries are active', () => {
    const text = assembleFeedbackPlaybook({ entries: [], defaultEntryIds: new Set() });
    expect(text).toMatch(/## Site knowledge\n\nNo site entries are active/);
    expect(text).not.toContain('cited_entries');
  });

  it('contains no IPv4 literal outside the RFC 5737 documentation ranges', () => {
    const ips = assembleFeedbackPlaybook(ARGS).match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? [];
    for (const ip of ips) expect(ip).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\./);
  });
});
