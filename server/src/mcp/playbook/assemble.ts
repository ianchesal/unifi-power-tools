import type { LensDb } from '../../db/lensDb.js';
import { listEntries, operatorBackedEntryIds, type PlaybookEntry } from '../../db/playbookStore.js';
import { CORE_PLAYBOOK, FEEDBACK_REVIEW_CORE, VERDICT_CORE } from './core.js';

export type SiteEntry = Pick<PlaybookEntry, 'id' | 'title' | 'body'> & {
  // Still shipped default text: not enough to close unblocked traffic.
  isDefault: boolean;
};

// The active entries as both playbooks present them.
export function activeSiteEntries(db: LensDb): SiteEntry[] {
  const backed = operatorBackedEntryIds(db);
  return listEntries(db, { status: 'active' }).map(({ id, title, body }) => ({
    id,
    title,
    body,
    isDefault: !backed.has(id),
  }));
}

export interface PlaybookOptions {
  // TRUSTED_ADMIN_NAMES from config: site data, so only ever added at runtime.
  trustedAdminNames: string[];
  // The active playbook entries, also site data.
  entries: SiteEntry[];
}

// The site-knowledge section of an install with no active entries.
export const NO_SITE_ENTRIES_SECTION = `## Site knowledge

No site entries are active on this install yet. Leave \`cited_entries\` empty: any cited id is rejected.`;

export function trustedAdminsSection(names: string[]): string {
  if (names.length === 0) {
    return `## Configured trusted admins

None are configured (\`TRUSTED_ADMIN_NAMES\` is empty), so treat every admin login or account change that reaches you as untrusted.`;
  }
  return `## Configured trusted admins

Admin names the operator trusts, matched exactly against the name in an audit event:

${names.map((n) => `- ${n}`).join('\n')}`;
}

const SITE_ENTRIES_INTRO =
  "When your verdict relies on one of these entries, put its id in `cited_entries`, and apply each entry only to what it literally names. Entries marked (default) are shipped defaults and can't on their own justify closing traffic that wasn't blocked.";

export function siteKnowledgeSection(entries: SiteEntry[]): string {
  if (entries.length === 0) return NO_SITE_ENTRIES_SECTION;
  const blocks = entries.map(
    (e) => `### [${e.id}] ${e.title}${e.isDefault ? ' (default)' : ''}\n\n${e.body}`
  );
  return ['## Site knowledge', SITE_ENTRIES_INTRO, ...blocks].join('\n\n');
}

export function assemblePlaybook(opts: PlaybookOptions): string {
  return [
    CORE_PLAYBOOK,
    trustedAdminsSection(opts.trustedAdminNames),
    siteKnowledgeSection(opts.entries),
  ].join('\n\n');
}

// The system prompt for the one-call verdict path (AI provider): the same
// judgment sections and site data as the MCP playbook, with no tools. Site data
// goes last so the static part stays a stable prefix between calls.
export function assembleVerdictPlaybook(opts: PlaybookOptions): string {
  return [
    VERDICT_CORE,
    trustedAdminsSection(opts.trustedAdminNames),
    siteKnowledgeSection(opts.entries),
  ].join('\n\n');
}

const FEEDBACK_ENTRIES_INTRO =
  'The active entries. An `edit` or `retire` names one of these ids in `entry_id`. Entries marked (default) are shipped defaults the operator has not written or changed.';

const FEEDBACK_NO_ENTRIES = `## Site knowledge

No site entries are active on this install yet, so every proposal is an \`add\`.`;

// The system prompt for the one-call feedback review (AI provider): the job, the
// shared suggestion rules, then the active entries. Existing proposals are not
// here: they go in the user's untrusted block.
export function assembleFeedbackPlaybook(args: {
  entries: PlaybookEntry[];
  defaultEntryIds: Set<number>;
}): string {
  if (args.entries.length === 0) return [FEEDBACK_REVIEW_CORE, FEEDBACK_NO_ENTRIES].join('\n\n');
  const blocks = args.entries.map(
    (e) =>
      `### [${e.id}] ${e.title}${args.defaultEntryIds.has(e.id) ? ' (default)' : ''}\n\n${e.body}`
  );
  return [FEEDBACK_REVIEW_CORE, '## Site knowledge', FEEDBACK_ENTRIES_INTRO, ...blocks].join(
    '\n\n'
  );
}
