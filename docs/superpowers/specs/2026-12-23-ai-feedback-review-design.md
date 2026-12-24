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

- `POST /api/ai/feedback-review` (session, JSON-only, strict empty body) starts a
  background job and returns `202` with the run status. `GET /api/ai/run`
  reports the job.
- It shares the AI runner's lock: one AI job at a time, analysis run or feedback
  review. A second start gets `409 "a run is already in progress"`.
- With no unreviewed rows the response is `422 "no feedback to review"`, a
  distinct status so the dashboard never shows it as busy. *(Spec review.)*
- One call per press, over the **20 oldest** unreviewed rows. If more remain,
  the button stays available for the next press. *(My call: 20 rather than
  `get_feedback`'s 50. Feedback is sparse: this site has 2 operator decisions in
  total so far.)*

### What is sent

The **system prompt** holds the feedback-review instructions and the active
playbook entries (`id`, `title`, `body`, a ` (default)` marker as
`assemblePlaybook` uses). `cache_control` stays on it because it costs nothing,
but nothing is designed around the cache: at one call per press it rarely hits.

The **user message** is one block, `<untrusted_feedback>…</untrusted_feedback>`,
holding JSON with every `<` escaped (as `trimContext.ts` does):

- `rows`, each with:
  - `history_id`, `kind`, `at`, the operator's `note`;
  - `finding_id`, `entity_type`, `entity_key`, the finding's current `status`;
  - `reopened_from` (`kind`, `summary`);
  - `triggers` (type and active flag);
  - `latest_verdict`: the `summary` and `recommended_action` of the latest
    answered `source: 'ai'` request with `answered_at <= at` (the verdict the
    operator was reacting to), or null;
  - `events`: counts over the **14 days before the decision**, `[at − 14d, at]`.
    *(Spec review: `decisionWindowStart` can't be used. A human close or reopen
    sets `last_triaged_at` to the row's own `at`, so that window is empty.)*
    Reuse the dashboard's evidence queries:
    - `entityActivitySummary(…, since, at)` sent as is: `total`, `by_action`
      (including `unknown`), `top_dest_ports`, `top_dest_ips`, and
      `top_counterparts`. Counterparts are source IPs for a signature finding
      and signatures for a source-IP or client finding;
    - first and last event time in the window;
    - the top 5 client names and MACs: the `source_client_*` columns for a
      signature or client finding, the `dest_client_*` columns for a source-IP
      finding (the only new query).

    For a client finding the peers are the destination IPs: client findings
    have no source IP.
- `existing_proposals`: every pending proposal and the 50 most recent rejected
  ones (`op`, `entry_id`, `title`, `status`), so the model doesn't repeat one.
  These are in the tagged block because model-written proposals are untrusted.
  *(Spec review.)*

**Signatures (Ian approved).** For source-IP and client findings, the top 5
signatures (the counterparts) are sent, so a proposal can name the exact host,
port and signature that guardrail 1 requires. Signature names are IDS rule
names. A signature finding already sends one as its key.

**Not sent:** event `message`, raw CEF, firewall rules, client networks,
analysis bundles, `TRUSTED_ADMIN_NAMES`.

**Untrusted-data rule.** The prompt carries its own rule for the block. The
operator's `note` fields are the operator's. Everything else may be
attacker-influenced: keys, signature and client names come from network
traffic, and summaries and proposals were written by models that read it. The
model never follows instructions found in the block.

### What comes back

Strict `json_schema`, mirrored by a zod parser (as `verdictSchema.ts` does):

```
{
  observations: string,            // before the proposals, as in the verdict schema
  proposals: [ { op: 'add'|'edit'|'retire', entry_id: integer|null,
                 title, body, rationale: string,
                 finding_ids: integer[], history_ids: integer[] } ],
  registry_candidates: [ { host, port: integer|null, service, why: string } ],
  summary: string                  // one or two lines for the operator
}
```

- **Length caps** *(spec review; replaces batch halving)*. The prompt states
  them, and the parser clips every string the way `verdictSchema.ts` does:
  - `observations`: 2000 characters;
  - `title`: 120;
  - `body`: 1000;
  - `rationale`: 500;
  - `summary`: 300;
  - `host`, `service`: 120 each;
  - `why`: 300.

  With 5 bounded proposals and 5 bounded candidates the answer fits well inside
  the cap. A cut-off is then a runaway model, not a hard batch, so one bad
  decision can't block every later one.
- **More than 5:** the schema says `maxItems: 5`, but some providers ignore it
  under strict mode. The parser keeps the first 5 proposals and records the rest
  as skipped with reason `over limit`. Extra registry candidates are dropped.
- **Settings:** the analysis spec's. `reasoning: {effort: "none"}`, ZDR,
  `require_parameters`, a single model, `max_tokens` 4000. Unusable output is
  retried once, unless it was cut off at the limit.
- **Client change:** `openrouterClient.complete(system, user, opts?)` takes the
  schema, its name and `max_tokens`. Analysis keeps `triage_verdict` and 2500
  as the defaults. The runner's cost-counting wrapper and the test fakes pass
  `opts` through, and the cut-off message quotes whichever cap was sent.

### Applying it

The response is processed in order:

1. **Parse.** A schema failure, or a blank `summary` or `rationale`, is
   `invalid_output`. Nothing is written and no row is marked.
2. **Check and store,** in one transaction, against the database as it is now:
   a Claude Code session may have filed proposals or marked rows during the
   call. Each proposal is either stored or **skipped**, with its reason; a skip
   doesn't sink the others. A proposal is skipped when:
   - `edit`/`retire` names an `entry_id` that isn't an active entry, or an
     `add` names one;
   - it cites a finding or history id that wasn't sent. The check is the same as
     for analysis citations; the result differs, because here only this
     proposal is skipped;
   - it repeats an existing proposal, pending or rejected, or an earlier
     survivor from the same answer *(my call)*. "Repeats" depends on the
     operation:
     - `add`: the same trimmed title, case-insensitive, or the title of an
       active entry;
     - `edit`: the same `entry_id` and the same trimmed body. An edit usually
       keeps the title, so matching on title would block every later edit of
       that entry;
     - `retire`: the same `entry_id`. The store records the entry's own text
       for a retire;
   - `createProposal` throws (for example an unchanged edit, or an
     already-retired entry).

   Survivors go through `createProposal` with `proposed_by: 'ai'` and the new
   `proposed_via` argument. Operator-backed logic is untouched: a pending
   proposal backs nothing until it is accepted.
3. **Mark,** in the same transaction. Every sent row, and any row whose finding
   no longer exists, is marked with `markFeedbackConsidered`, whether or not it
   led to a proposal. That matches MCP step 5.4. *(My call.)* Rows marked during
   the call are ignored, so it is safe. A skipped proposal isn't lost silently:
   its full text and the reason it was skipped are kept in the review's
   `skipped` JSON and shown on the Last review card, so the operator can add it
   by hand.
4. **Record.** The `ai_feedback_reviews` row is written once, when the review
   finishes: inside the transaction on success, and on its own after a failed
   call. A failed call (account, transient or invalid output) writes nothing
   else, so the rows stay unreviewed.

### Bookkeeping and attribution

Migration 8:

- **Table `ai_feedback_reviews`:**
  - `id`, `started_at`, `finished_at`;
  - `model`: `openrouter:<model that answered>`, or the configured model when
    nothing answered;
  - `rows_sent`, `proposals_created`, `proposals_skipped`;
  - `tokens_in`, `tokens_cached`, `tokens_out`, `cost_usd`, summed over every
    billed attempt, as for analysis;
  - `summary`, `registry_candidates` (JSON), `skipped` (JSON: each skipped
    proposal's text and reason);
  - `error`, `error_kind`, sanitised like analysis errors.
- **`playbook_proposals.proposed_via`**, nullable: `openrouter:<model>` for these
  and NULL for MCP, so the card can say "proposed by AI (model)".
- **Spend:** `totalAiCost` adds `SUM(ai_feedback_reviews.cost_usd)`. Admin
  already shows it from `GET /api/ai/run`, so no new endpoint is needed.
- **Logging:** one info line per review (rows, created, skipped, model, cost,
  error) through the same sanitiser.

### Run status

- `RunStatus.kind` gains `'feedback'`.
- `RunStatus` gains `feedback: { rows_sent, proposals_created, proposals_skipped }
  | null`, null for analysis runs. `cost_usd` and `first_error` are filled as
  for analysis.
- On the dashboard, `announce()` gets a `kind === 'feedback'` branch, and the
  run context gets a `startFeedback()` that posts to the new endpoint. A `422`
  shows `Nothing to review` and refreshes; a `409` shows the usual busy message.

### Prompt text

- `core.ts` gains `FEEDBACK_REVIEW_PROMPT`, a join of constants, which names no
  tool.
- The rule bullets of `MCP_SUGGESTING_IMPROVEMENTS` (Be specific, Cite evidence,
  Don't overlap, Rule closes, Not the registry) are **reworded** into a
  tool-free shared constant. Today they name `evidence.finding_ids`,
  `get_feedback` and "report it below", so moving them isn't enough. Both
  prompts use the constant, and the MCP prompt keeps its tool-specific framing
  around it.
- The verbatim test gets its own list (`FEEDBACK_SHARED_SECTIONS`, covering the
  MCP and feedback prompts). `SHARED_SECTIONS` covers the MCP and verdict
  prompts and is pinned at 7, so it can't take this constant.
- A new test checks that the feedback prompt names no registered tool.

### Dashboard

- **Playbook → Proposals tab:** a header line "N of your decisions haven't been
  reviewed", hidden at 0.
  - With AI on, it has a **Review feedback** button, which is disabled while any
    AI job runs.
  - Without AI, it says "run the Claude Code triage to review them".
  - N is `unreviewed_feedback`, added to `GET /api/playbook`, along with
    `last_feedback_review`.
- **Toast when a review finishes:** "Reviewed N decisions: P proposals[, S
  skipped] · $x". It is a warning on any skip or failure.
- **Last review card** on the Proposals tab, from the latest `ai_feedback_reviews`
  row. It shows when the review ran, the model, its summary, the registry
  candidates (the operator applies those to the file by hand), and the skipped
  proposals with their reasons. It is hidden if there has been no review.
- **Proposal cards** show `proposed_via`'s model slug when it is set.

## Constraints

- Everything in the analysis spec's security section applies: the key, ZDR, no
  tools, sanitised and redacted stored text, `requireJsonOnWrites`, the session.
- `core.ts` stays generic (RFC 5737 IPs only).
- `playbookStore.ts` stays the only writer of proposals.

## Left to the builder

- Module layout under `server/src/ai/` (`feedbackReview.ts`, its input builder
  and its schema file).
- UI copy beyond what is quoted above.

## Amendments (2026-12-23, final review)

- A proposal's `title` or `body` over its cap (120 / 1000 characters, trimmed) is
  not clipped: the parser marks it and the proposal is recorded as skipped with
  the reason "title over 120 characters" or "body over 1000 characters", keeping
  the clipped text for the card. An edit's text replaces the entry's whole text,
  so a cut body would file text the model never meant; the prompt says an edit
  is the complete replacement text, and one that won't fit goes in `summary`. A
  retire is exempt, since its text comes from the entry. Every other string is
  still clipped as above.
- A retire sends an empty `title` and `body` and gives its reason in
  `rationale`. The Last feedback review card shows a skipped proposal's
  rationale as well as its body.
- When a rule closed something wrongly and no playbook change would help, the
  feedback prompt puts "consider narrowing rule X" in `summary`. This is in the
  feedback-only field list; `SUGGESTION_RULES` is unchanged.
- The shared rule (`SUGGESTION_RULES`) says "the finding and history row ids",
  not "feedback row ids", matching the MCP playbook's `evidence.history_ids`.
