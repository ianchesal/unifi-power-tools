# AI feedback review via OpenRouter: design

Status: draft, 2026-12-23. Builds on
`docs/superpowers/specs/2026-12-23-openrouter-analysis-design.md` (the
"analysis spec" below), which this follows wherever it is silent.

## Why

The playbook learns from the operator's decisions. Every human close (`handled`,
`not a concern`) and reopen is a `finding_history` row, and today only a Claude
Code triage session reviews them: `get_feedback` → `propose_playbook_change` →
`mark_feedback_considered` (run procedure step 5 in `mcp/playbook/core.ts`).
In-app OpenRouter analysis gives verdicts only, and with a key set the dashboard
no longer shows the triage command. An operator who only presses buttons gets a
playbook that never learns. This adds a **Review feedback** button that does
step 5 server-side.

## Goals

- One button press reviews unreviewed operator decisions with the configured
  OpenRouter model and files any suggestions as **pending** proposals, which
  the operator accepts, edits or rejects on the Playbook page exactly as today.
- Same security posture as analysis: no tools, ZDR, strict JSON schema, the key
  never leaves `config`, untrusted text tagged.
- Cheap: one call per press.

## Non-goals

- Accepting anything automatically. No scheduled runs.
- Writing `homelab-services.json`. Registry candidates are reported, not applied
  (as the MCP procedure does).
- Reviewing AI verdicts or rule closes the operator didn't touch.
- Changing the Claude Code flow. It keeps working, and both paths draw from the
  same unreviewed rows.

## Anti-goals

- A proposal taking effect without the operator.
- Attacker-influenced text becoming playbook text without the operator reading
  it. Acceptance stays the gate; the input keeps attacker text to a minimum.
- The key in a database, response, log line or error.

## Approaches (Ian picked 1)

1. **Review feedback button (chosen).** A separate call over the operator's own
   decisions. The input is mostly the operator's actions and notes, not event
   text.
2. **Optional proposal in each verdict.** No extra call, but suggestions come from
   a model reading attacker-influenced events, so a crafted event could draft a
   misleading entry.
3. **Leave it with Claude Code** and add a reminder. Doesn't fix the gap.

## Design

### Trigger and lock

- `POST /api/ai/feedback-review` (session, JSON-only, like `/api/ai/run`). It
  starts a background job and returns its status. `GET /api/ai/run` reports it.
- It shares the AI runner's lock: one AI job at a time, whether an analysis run
  or a feedback review. A second start gets `409`. `RunStatus.kind` gains
  `'feedback'`, so the existing poller and toasts follow it.
- One call per press, over the **20 oldest** unreviewed rows. If more remain,
  the button stays available for the next press. *(My call: 20 rather than
  `get_feedback`'s 50 keeps the answer well inside the token cap. Feedback is
  sparse: this site has 2 operator decisions in total so far.)*
- `409` with `"no feedback to review"` when there are no rows.

### What is sent

The system prompt (cached prefix) holds:

- the feedback-review instructions;
- the active playbook entries (`id`, `title`, `body`, a default marker);
- pending and rejected proposals (`op`, `entry_id`, `title`), so the model
  doesn't repeat one.

The user message holds the rows, each with:

- `history_id`, `kind`, `at`, the operator's `note`;
- `finding_id`, `entity_type`, `entity_key`, the finding's current `status`;
- `reopened_from` (`kind`, `summary`);
- **finding facts**, so a proposal can name exact hosts, ports and signatures
  (Ian chose this over bare rows and over the full analysis context):
  - `triggers` (type and active flag);
  - the latest AI verdict's `summary` and `recommended_action`, if any;
  - **event counts** over the finding's decision window, up to the decision
    (`decisionWindowStart` → the history row's `at`), computed in SQL from
    `events.db`:
    - total events, and blocked vs allowed;
    - the top 5 `dest_port` values with counts;
    - the top 5 peer IPs with counts (the source for a signature or client
      finding, the destination for a source-IP finding);
    - the top 5 client names and MACs with counts;
    - first and last event times.

No event `message`, `signature` text beyond the entity key, or raw CEF is sent,
and no firewall rules, client networks, analysis bundles or
`TRUSTED_ADMIN_NAMES`. The counts are numbers, addresses and names.

These are wrapped in the same untrusted-data tags as analysis, with `<`
escaped:
- `entity_key`: a signature key carries the IDS rule name from event data;
- `reopened_from.summary` and the verdict summary and action: written by a
  model that read events;
- client names: set on the network, so attacker-influenceable.

The operator's notes are the operator's.

### What comes back

Strict `json_schema`, mirrored by a zod parser (as `verdictSchema.ts` does):

```
{
  observations: string,            // before the proposals, as in the verdict schema
  proposals: [ { op: 'add'|'edit'|'retire', entry_id: integer|null,
                 title, body, rationale: string,
                 finding_ids: integer[], history_ids: integer[] } ],   // at most 5
  registry_candidates: [ { host, port: integer|null, service, why: string } ], // at most 5
  summary: string                  // one or two lines for the operator
}
```

Settings are the analysis spec's: `reasoning: {effort: "none"}`, ZDR,
`require_parameters`, a single model. Unusable output is retried once, unless
it was cut off at the limit.

- **Output cap:** `max_tokens` is 4000 for this call.
- **Client change:** `openrouterClient.complete` takes the schema, its name and
  `max_tokens` as parameters. Analysis keeps `triage_verdict` and 2500. The
  cut-off error message quotes whichever cap was sent.
- **After a cut-off:** the next press halves the batch (20 → 10 → 5 → 1), so one
  bad batch can't block the feature. *(My call.)*

### Applying it

The response is processed in order:

1. **Parse.** A schema failure, or blank `summary`/`rationale`, is
   `invalid_output`. Nothing is written and no row is marked.
2. **Check each proposal.** A bad proposal is **skipped** and counted, with its
   reason. It doesn't sink the others. A proposal is skipped when:
   - an `entry_id` is not an entry that was sent;
   - an evidence id was not sent (the same rule as analysis citations, which are
     rejected rather than dropped);
   - it repeats a pending or rejected proposal *(my call)*. "Repeats" depends
     on the operation:
     - `add`: the same trimmed title, case-insensitive.
     - `edit`: the same `entry_id` and the same trimmed body. An edit usually
       keeps the title, so matching on title would block every later edit of
       that entry.
     - `retire`: the same `entry_id`. The store records the entry's own text
       for a retire.
   - `createProposal` throws (for example an unchanged edit, or an
     already-retired entry).
3. **Store.** Each survivor goes through `createProposal` with
   `proposed_by: 'ai'`. Operator-backed logic is untouched: a pending proposal
   backs nothing until it is accepted.
4. **Mark.** Every sent row is marked with `markFeedbackConsidered`, whether or
   not it led to a proposal. That matches MCP step 5.4. *(My call.)* A skipped
   proposal isn't lost silently: its full text and the reason it was skipped
   are kept in the review's `skipped` JSON and shown on the Last review card,
   so the operator can add it by hand. Leaving rows unreviewed would loop on
   the same skip.

Steps 3 and 4 run in one transaction. A failed call (account, transient,
invalid) writes nothing except the review record below, so the rows stay
unreviewed.

### Bookkeeping and attribution

Migration 8:

- **Table `ai_feedback_reviews`:**
  - `id`, `started_at`, `finished_at`, `model` (`openrouter:<model that
    answered>`);
  - `rows_sent`, `proposals_created`, `proposals_skipped`;
  - `tokens_in`, `tokens_cached`, `tokens_out`, `cost_usd` (summed over every
    billed attempt, as for analysis);
  - `summary`, `registry_candidates` (JSON), `skipped` (JSON reasons);
  - `error`, `error_kind`, sanitised like analysis errors.
- **`playbook_proposals.proposed_via`**, nullable: `openrouter:<model>` for these
  and NULL for MCP, so the card can say "proposed by AI (model)".
- **Admin's "total spend"** adds `SUM(ai_feedback_reviews.cost_usd)`.
- **Logging:** one info line per review (rows, created, skipped, model, cost,
  error) through the same sanitiser.

### Prompt text

- `core.ts` gains `FEEDBACK_REVIEW_PROMPT`, a join of constants, and it names no
  tool.
- The rule bullets of `MCP_SUGGESTING_IMPROVEMENTS` (Be specific, Cite evidence,
  Don't overlap, Rule closes, Not the registry) are **reworded** into a
  tool-free shared constant. Today they name `evidence.finding_ids`,
  `get_feedback` and "report it below", so moving them isn't enough. Both
  prompts use the constant, and the MCP prompt keeps its tool-specific framing
  around it.
- The verbatim test gets its own list (`FEEDBACK_SHARED_SECTIONS`, MCP and
  feedback prompts). `SHARED_SECTIONS` covers the MCP and verdict prompts and is
  pinned at 7, so it can't take this constant.
- A new test checks that the feedback prompt names no registered tool.

### Dashboard

- **Playbook → Proposals tab:** a header line "N of your decisions haven't been
  reviewed".
  - With AI on, it has a **Review feedback** button, which is disabled while any
    AI job runs.
  - Without AI, it says "Run the Claude Code triage to review them".
  - N comes from a new `unreviewed_feedback` count in `GET /api/playbook` (or its
    existing summary endpoint, builder's call).
- **Toast when a review finishes:** "Reviewed N decisions: P proposals[, S
  skipped] · $x". A warning on any skip or failure.
- **Last review card** on the Proposals tab, from the latest `ai_feedback_reviews`
  row: when it ran, the model, its summary and the registry candidates (the
  operator applies those to the file by hand). It is hidden if there has been
  no review.
- **Proposal cards** show `proposed_via`'s model slug when it is set.

## Constraints

- Everything in the analysis spec's security section applies: the key, ZDR, no
  tools, sanitised and redacted stored text, `requireJsonOnWrites`, the session.
- `core.ts` stays generic (RFC 5737 IPs only).
- `playbookStore.ts` stays the only writer of proposals.

## Left to the builder

- Module layout under `server/src/ai/` (`feedbackReview.ts` and its schema file).
- Where the unreviewed count is served.
- UI copy beyond what is quoted above.
- Whether the review reuses `openrouterClient.complete` as is, which it
  should: same request shape and a different `response_format` schema. If the
  schema is baked into the client, make it a parameter.
