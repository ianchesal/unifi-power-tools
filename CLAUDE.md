# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

**unifi-power-tools**: one service (one process, one image, one `/mcp`) that
does three jobs for a UniFi network. It was three repos until v2.0.0
(`unifi-siem-sink`, `unifi-mcp-server`, `unifi-siem-lens`); see
`docs/superpowers/specs/2026-11-26-unifi-power-tools-merge-design.md`.

1. **Syslog ingest** (`server/src/ingest/`): a UDP listener parses the
   gateway's CEF export into `events.db`.
2. **UniFi Network API tools** (`server/src/unifi/`): firewall, policies,
   networks, clients, traffic rules, port forwards, monitoring, as MCP tools.
   Write tools are registered only with `UNIFI_ALLOW_WRITES=true`.
3. **Analysis and triage**: scheduled heuristics
   (new-signature/new-source-IP detection, internal-source flagging,
   repeat-offender tracking, z-score anomaly detection) produce *findings*,
   served in a React dashboard and over MCP. A finding the rules can't close
   is auto-queued as a request. By default the service has no LLM access of
   its own (no API key): a Claude Code session (subscription-authenticated, configured
   with this project's `/mcp` endpoint) fetches pending requests, reasons
   about them with real event context, and posts a verdict (`close` or
   `attention`) back via `submit_analysis`. With an optional AI provider
   (`AI_PROVIDER`: OpenRouter or a LiteLLM proxy), the operator can instead
   press a button and the server sends pending requests to its model
   (`server/src/ai/`). The MCP
   handoff works either way. Inside the code this layer is
   still called "lens" (`lens.db`, `LensDb`).

A second, purely code-driven layer runs first: a set of rules (trusted-admin
console logins, WAN/operational noise, blocked reputation-blocklist IDS hits,
...) close a finding the moment it's detected, with no Claude Code session
ever involved, for the cases where the verdict is mechanical rather than
something worth an LLM's attention.

See `docs/superpowers/specs/2026-08-31-lens-design.md` for the full design
spec (architecture rationale, trigger/finding lifecycle rules, and the
decisions behind the analysis heuristics), and
`docs/superpowers/specs/2026-09-01-rule-based-triage-design.md` for the
rule-based auto-triage layer specifically — both are not gitignored from
the published repo the way `docs/superpowers/` normally would be, since
they're the primary architecture reference for this project going forward.

## Commands

```bash
npm install                 # installs both workspaces (npm workspaces: server, web)
npm run dev                  # concurrently: server dev + web (Vite) dev, proxied together
npm run build                 # builds web then server
npm start                     # runs the built server (serves API + MCP + built dashboard)
npm test                      # server + web test suites (vitest)
npm run lint                  # biome (server) + oxlint (web)
```

Run the web tests alone: `npm test -w web` (vitest + Testing Library on jsdom, `web/tests/`).
Run a single server test file: `cd server && npx vitest run tests/analysis/findings.test.ts`
Run tests matching a name: `cd server && npx vitest run -t "some test name"`

`npm run dev -w server` (`node --watch --experimental-strip-types src/index.ts`)
is currently broken on Node 24.x/25.x (`--experimental-strip-types` doesn't
resolve `.js`-suffixed relative imports against sibling `.ts` files). Use
`npm run build -w server && npm run start -w server` instead, alongside
`npm run dev -w web` for the frontend.

Node >= 24 is required (uses `node:sqlite`, built in — no better-sqlite3 or
other native SQLite dependency). `undici` is the one HTTP dependency, for the
UniFi client's TLS-skip `Agent`.

## Architecture

Two npm workspaces: `server/` (Node/TS, Express, MCP SDK) and `web/`
(React 19, Vite, Tailwind v4, shadcn/ui on Radix, Recharts via shadcn's chart
wrapper, plus Sonner toasts and a cmdk palette). In production the server serves the built dashboard
(`web/dist`) statically alongside its own API and MCP endpoint — one
process, `server/src/server.ts`'s static/SPA-fallback middleware is
registered *after* the `/api`, `/mcp`, `/health` and `/ready` routes so it
can never shadow them. `server/src/index.ts` only loads config, installs a
logging (non-exiting) `unhandledRejection` handler and calls `start()`
(`server/src/start.ts`), which opens both DBs, seeds the playbook, **binds the
syslog listener before the boot-time analysis runs** (they're synchronous and
block the event loop), starts the hourly purge/analysis and daily timers, and
listens. A failure to open the events DB or bind the syslog port is fatal.

### Dashboard (`web/`)

shadcn components are generated into `web/src/components/ui/` (`components.json`,
preset `radix-nova`); edit them only for tokens. Theme tokens, including the
status colours `--critical/--warning/--good/--info`, live in `web/src/index.css`;
there is no other stylesheet. Pages (`src/pages/`) sit in a sidebar shell
(`src/shell/`) under `react-router`: `/` (Today: the first finding needing the
operator, opened in place, or `AllClear`), `/findings`, `/findings/:id` (no
single-finding API exists, so `findFindingById` searches attention → triaging →
closed), `/trends`, `/playbook` (`?tab=`, `#entry-N`), `/admin`
(`?confirm=backfill` opens, never runs, the backfill). Logic with rules worth
testing lives in `src/lib/` (`findingLogic.ts`'s `hasCurrentRecommendation` is the
stale-recommendation rule). One `RefreshProvider` key drives every refetch;
action results are Sonner toasts. Today and `/findings/:id` share
`findings/FindingView.tsx`; `web/DESIGN.md` is the design reference.

`GET /api/findings/:id/evidence` (`server/src/api/evidence.ts`) backs the results
table: the 24h up to the finding's last event before its verdict, against its own
previous 14 days (no range below 7 days of history), and activity since the verdict
separately. It is recomputed from `events.db`, not read from the stored AI bundle,
whose `firewallSummary` must never reach the dashboard. The page states counts and
never judges whether they support the verdict. Keep "events" out of `/api` paths:
ad blockers filter it.

### Two SQLite databases

- **`events.db`** (path via `EVENTS_DB_PATH`) — the syslog event store,
  migrated by `server/src/db/eventsDb.ts` (WAL, `auto_vacuum`, its own
  numbered migrations; migration 3 re-parses client events and is safe to
  re-run). `openEventsDb` returns **two connections**: a read-write
  `writer` used only by ingest (`insertEvent`) and the hourly retention purge
  (`purgeOldEvents`, `RETENTION_DAYS`), and a **read-only** `reader` for
  analysis, `/api` and `/mcp`, so code handling attacker-influenced event text
  can't write events. (For `:memory:` the reader shares the writer's
  connection.) Analysis queries live in `db/eventQueries.ts`; the MCP event
  tools' filter/stat queries in `db/eventSearch.ts`.
- **`lens.db`** (path via `LENS_DB_PATH`) — this project's own store,
  migrated the same numbered-`MIGRATIONS`-array way `eventsDb.ts` migrates its
  own DB (`server/src/db/lensDb.ts`). Holds `baselines` (rolling per-
  signature daily counts for anomaly detection), `seen_signatures` /
  `seen_source_ips` (first-seen tracking), `findings`, and
  `analysis_requests` (the Claude Code handoff queue), plus `seen_clients`
  (first-seen tracking for client findings, below), `finding_history`
  (the per-finding audit trail, written by `pipeline.ts`), `meta` (the
  session-signing secret), `ai_feedback_reviews` (one row per AI-provider
  feedback review: cost, summary, registry candidates, skipped proposals) and
  the playbook tables `playbook_entries`, `playbook_proposals` and
  `playbook_defaults_seen`.

### Analysis engine (`server/src/analysis/`)

Pure-function heuristic modules (`cidr.ts`, `newEntity.ts`,
`repeatOffender.ts`, `baseline.ts`) with zero I/O, orchestrated by
`runner.ts`'s `runHourlyChecks`/`runDailyAnomalyCheck`, scheduled from
`index.ts`. Each check runs in its own try/catch (`runCheck` helper in
`runner.ts`) — one broken heuristic must never block the others for that
run, mirroring the sink's "never stop listening" philosophy.

`IGNORED_SIGNATURE_KEYS` (in `newEntity.ts`) lists exact `category|signature`
pairs excluded from analysis entirely — filtered out of the runner's hourly
event scan and the daily anomaly baselines, so they never become findings
at all (unlike the rule-triage layer below, which closes findings after
creation). Currently just `siteactivity|2154`, the UniFi Protect doorbell ring.
Findings that predate a key's addition to the list are cleaned up by the
admin backfill, via an `ignored_signature` rule checked first in
`matchRules`'s signature branch (no completeness counts — the key alone
pins it).

**Client findings** (`entity_type: 'client'`, keyed by `source_client_mac`
exactly as ingest stores it — lowercase, never re-normalised, never a
name) cover LAN hosts UniFi identified only by name/MAC, which ingest stores
with `source_ip` NULL. Only *client-only Security events* back them:
`source_ip IS NULL AND source_client_mac IS NOT NULL AND category IN
CLIENT_SECURITY_CATEGORIES` (`newEntity.ts`), ignored signatures excluded.
`runner.ts`'s `client` check computes new clients as `allClientMacs` (all
event history) minus `seen_clients`, so the first run after deploy seeds
findings for historical client-only alerts; each gets `new_client` +
`internal_source` (always — LAN by definition; it's there so clients rank
with internal IPs). `repeat-offender-client` mirrors the IP repeat-offender
pass in its own `runCheck`. Client findings never get rule triage:
`matchRules` returns null for them and the backfill skips them, so they are
always queued for AI — without that guard a client finding would fall into
the signature branch with its MAC parsed as a signature key.
Client and IP findings for the same host are deliberately not merged (see
`docs/superpowers/specs/2026-11-25-client-entities-design.md`).

`isAnomalous` (in `baseline.ts`) is deliberately one-sided: only a spike
above the trailing baseline registers, never a drop. A drop in alert volume
is more likely a collection/operational problem than a security one for an
IDS/IPS use case.

**Findings lifecycle** (`server/src/analysis/findings.ts`, `pipeline.ts`) is
the most spec-critical area — read both, and
`docs/superpowers/specs/2026-11-25-findings-triage-redesign-design.md`, before
touching it. A finding is `triaging` (waiting on rules/AI), `attention` (the
operator should do or verify something in UniFi) or `closed` (with `closed_by`
`rule | ai | human | system`, the last for migrated legacy rows). A finding
accumulates `triggers`; `anomaly` and `repeat_offender` are "standing"
(`reevaluateTrigger` flips `active`) but triggers **never change status** —
the one exception is `applyTrigger` sending a rule-closed finding that gains
`internal_source` back to `triaging`. Status changes only through
`pipeline.ts`, the single transition module (`closeByRule`, `applyAiVerdict`,
`humanClose`/`humanReopen`, `reanalyze`, `recheckStillClosed`/`recheckRequeue`):
each asserts the transition is legal (`assertTransition`), cancels any pending
analysis request when the finding leaves `triaging`, and writes
`finding_history` rows, all in one transaction (re-entrant via `atomically`).
`last_activity_at` is maintained by the hourly run; `last_triaged_at` is the
last decision, and `decisionWindowStart` (that, else `closed_at`, else
`first_seen - 14d`) is where "activity since the last decision" starts.
`sinceLastDecisionStart` (`findings.ts`) is the AI-analysis variant: it starts
at `first_seen - 24h` when `internal_source` reopened a rule close, and both the
context bundle's `since_last_decision` and the guardrail count from it, so the
guardrail never counts fewer unblocked alerts than the analyst was shown.

**Recheck** (`runDailyRecheck` in `runner.ts`, run after the daily anomaly
check): a `closed` finding with `last_activity_at` past its last decision (and
no recheck in 24h, `isRecheckDue`) is re-run through `matchRules` over the
decision window; a match keeps it closed, anything else is re-queued for AI
with `is_recheck` set, and the verdict must then supply `why_now`.

### MCP handoff (`server/src/mcp/`, `server/src/db/analysisRequestsStore.ts`)

`mcp/server.ts`'s `createMcpServer` builds the per-request `McpServer`
(name `unifi-power-tools`)
(stateless transport, one per `/mcp` request) with `instructions` pointing at
the playbook, the event tools (`mcp/eventTools.ts`: `list_events`,
`get_event`, `get_categories`, `get_event_stats`), the analysis tools below,
the playbook tools (`playbookTools.ts`), the UniFi tools when UniFi is
configured, the `triage` prompt and the `get_playbook` tool. The triage slash
command comes from the client's config key, not the server name, so it is
`/mcp__unifi-power-tools__triage` only if the entry is named that
(`.mcp.json.example` does). Both serve `assemblePlaybook({ trustedAdminNames, entries })`
(`mcp/playbook/`): the code-owned core (`core.ts`), a "Configured trusted
admins" section built from `TRUSTED_ADMIN_NAMES`, and a "Site knowledge"
section built from the active playbook entries. Both site sections are assembled
on each call (site data never goes in the repo). The core is public, so it must
stay generic: no real addresses, hostnames, port forwards or VPN endpoints. A
test rejects IPv4 literals outside RFC 5737, and another fails if the playbook
names a tool that isn't registered: always-on tools with UniFi off, every tool
with UniFi stubbed (`UNIFI_ONLY_TOOLS` in `core.ts` lists the UniFi-only
ones). The core also tells triage never to call UniFi write tools.

Queueing needs no click: the pipeline queues an `analysis_requests`
row (`queueForAnalysis`, at most one `pending` per finding) for every finding
the rules don't close, including client findings, and for rechecks
(`is_recheck`). The context bundle is **not stored at queue time** — it is
built when a session fetches it (`mcp/context.ts`, `buildAnalysisContext`):
the finding, `finding_history`, prior analyses, recent matching events (LIMIT
20), baseline history, `since_last_decision` counts (total and unblocked IPS
alerts), a `recheck` before/after summary, and optional UniFi / homelab
enrichment. Tools: `get_pending_analyses {limit?}`,
`get_analysis_context {id}`, and `submit_analysis {id, verdict: 'close' |
'attention', risk_level, summary, reasoning, recommended_action?, why_now?,
cited_entries?}`. `submit_analysis` goes through `applyAiVerdict`, which runs
the guardrails in `analysis/verdict.ts` before any write (a rejected verdict
leaves the request pending): non-blank summary/reasoning, `attention` needs
`recommended_action`, a recheck needs `why_now`, every `cited_entries` id must
be an active playbook entry (`activeEntryIds`), and a `close` made while
unblocked IPS alerts exist since the last decision, or while the sink can't be
checked (fails closed), must cite at least one operator-backed entry
(`operatorBackedEntryIds`, below). It also throws on an already-answered,
cancelled or nonexistent request.

`analysis_requests.source` (`'ai' | 'rule'`) distinguishes an AI verdict
(`analyzed_by`: `claude_code`, `openrouter:<model>` or `litellm:<model>`) from one the rule engine wrote directly (`closeByRule`); rule rows are
inserted already `answered`, never pass through `pending`, and the dashboard
shows which produced a decision.

### AI analysis (`server/src/ai/`)

Optional: `config.ai` is null without `AI_PROVIDER` (or the deprecated
`OPENROUTER_API_KEY`). Design:
`docs/superpowers/specs/2026-12-23-openrouter-analysis-design.md`, and for what
LiteLLM does differently `docs/superpowers/specs/2026-12-24-litellm-analysis-design.md`.

- **Providers.** `AiClient` (`client.ts`: `provider`, `model`, `complete`) has
  one implementation per provider, picked by `createAiClient` from
  `config.ai.provider`; `chatHttp.ts` holds the response reading, error naming
  and key redaction both share. Errors are `AiError` (`kind` `account |
  transient | invalid_output`, `status`, `usage`, `retryable`), named after the
  provider called. Attribution is `<provider>:<answering model>`.
  `openrouterClient.ts` looks the model up on `/models` once (needs
  `structured_outputs`), sends `provider: { zdr: true, require_parameters: true
  }`, `reasoning: { effort }` (retrying `none` as `low` on a reasoning-effort 400)
  and a `cache_control` system block; cost is `usage.cost`. `litellmClient.ts`
  posts to `<AI_BASE_URL>/chat/completions` with none of that (the proxy's model
  alias owns reasoning and routing), a plain-string system message, and no
  `Authorization` header without a key; cost is the `x-litellm-response-cost`
  header, 0 when missing or unparseable. Both map 408/429/5xx to `transient` and
  any other non-2xx to `account`, and never follow redirects.
- **No tools.** One request per finding, a single `model` and a strict `json_schema`. The
  model reads attacker-influenced event text, so it can only answer. Context is
  `buildAnalysisContext` cut down by `trimContext.ts` (no firewall rules, the
  enricher's client network, `raw` or previous attempt) and tagged as untrusted; the answer
  goes through `verdictSchema.ts` and then `applyAiVerdict`, with the guardrail
  context from `analysis/guardrailContext.ts` that `submit_analysis` also uses.
- **Runs** (`runner.ts`, `GET`/`POST /api/ai/run`): button-triggered only, one
  at a time, sequential, at most 25 requests, status in memory. (`POST
  /api/analysis/run` is the unrelated hourly checks.) An account or config
  error stops the run; other failures move on to the next request. Requests
  whose last attempt was an account error sort after all others, so one
  content-specific 4xx can't pin the top of the queue. `GET /api/ai/run` (polled
  every 2 s) has its own rate limit, outside the general `/api` one. Each
  request gets one info log line (outcome, answering model, cost, sanitised
  error) and each run a summary. Unusable output is retried once, except an
  answer cut off at `max_tokens` (2500; `AiError.retryable` false).
  With `ai_enabled` the dashboard hides the Claude Code triage command.
- **Shared playbook text.** The verdict prompt (`VERDICT_PLAYBOOK`) and the MCP
  playbook are joins of constants in `mcp/playbook/core.ts`. A section both
  prompts use must be in `SHARED_SECTIONS` (a test checks each appears verbatim
  in both), and the verdict prompt names no tool.
- **Attempt bookkeeping.** Tokens and cost accumulate on the request over every
  attempt. A failure leaves it pending with `last_attempt_*`/`last_error*`. A
  rejection is sticky: later failures keep it, and queue runs skip the request
  (`undecided` in `/api/queue`) until an event for its entity arrives after
  `rejected_at`, which is the context-build time, not the failure time. A rejected verdict is never retried with its error fed back.
- **Feedback review** (`feedbackReview.ts`, `POST /api/ai/feedback-review`, the
  Playbook page's **Review feedback**): one call over the 20 oldest unreviewed
  feedback rows, under the same one-job lock as runs (409 when busy, 422 with
  nothing to review). The system prompt carries the active playbook entries
  (defaults marked ` (default)`). The `<untrusted_feedback>` block carries, per
  row, its kind, time and note, the finding's key, status and triggers, the
  close a reopen undid, and the latest AI verdict's summary and recommended
  action; the finding's events over the 14 days before the decision (totals by
  action, top destination ports and IPs, top 5 counterparts, top client names
  and MACs, first and last event times); and pending and recently rejected
  proposals. Never event messages, raw CEF, firewall rules, client networks or
  `TRUSTED_ADMIN_NAMES`. At most 5 proposals and 5 registry candidates, strings
  capped (a proposal over its title or body cap is skipped, not cut, in
  `feedbackSchema.ts`, never the store), `max_tokens` 4000. It only creates
  pending `ai` proposals (with `proposed_via`), skipping invalid or repeated ones with a reason, marks the
  sent rows, and records an `ai_feedback_reviews` row; a failed call marks
  nothing. The prompt (`FEEDBACK_REVIEW_CORE` in `core.ts`) names no tool.
- **The key never leaves `config`** except as the client's `Authorization`
  header: not in either database, a response, a log line or an error message.

### Playbook (site knowledge)

Operator-approved entries about this network, learned through proposals.

- **One writer, every change a proposal.** `db/playbookStore.ts` is the only code
  that writes `playbook_entries` and `playbook_proposals`. An entry's text and
  status change only when a proposal is accepted (`add`, `edit`, `retire`;
  nothing is deleted, and an edit reactivates a retired entry). The store owns a retire's
  text: it copies the entry's title and body at creation and again at accept,
  ignoring the caller's text and edits. Retiring an already retired entry is
  rejected, as is an `ai` edit whose text matches the entry: accepting that would
  make default text operator-backed while the page shows two identical columns.
  `humanChange` records a dashboard change as a proposal and accepts it at once,
  so the proposal table is the change log. MCP and the feedback review can only
  create pending `ai` proposals; `proposed_via` is `<provider>:<model>` for the
  review's and NULL otherwise. Outside seeding (which accepts a new default's `add` and rejects a
  superseded default update), only REST (`api/playbook.ts`) accepts or rejects:
  every write there requires a JSON body so a cross-site request can't make one,
  and the accept body is strict, so a misspelled field is a 400.
- **Operator-backed** (`operatorBackedEntryIds`): active entries whose latest
  accepted proposal isn't `proposed_by: 'default'`, or has `edited_on_accept`
  (the accepted title or body differs from what was proposed). So a default
  update accepted as proposed makes or leaves the entry a default. Shipped default text
  can't by itself justify closing unblocked traffic; the playbook marks it
  ` (default)`. The API's `is_default` is the negation, so it is also true for
  every retired entry: only label active ones. The check covers who stands behind
  a cited entry, not whether it applies.
- **Seeding** (`mcp/playbook/defaults.ts`, `seed.ts`, run at startup): a
  never-seen `key` becomes an active entry; a higher `version` becomes a pending
  `edit` proposal, superseding an undecided `default` one for that entry, even if
  the entry is retired; a default removed from code leaves its entry alone.
  `playbook_defaults_seen` (written by `seed.ts`) tracks the handled version.
  `key` is stable forever; raise `version` when changing the text.
- **Learning loop:** `get_feedback` returns unreviewed
  `human_closed_handled` / `human_closed_not_concern` / `human_reopened` history
  rows. A reopen carries `reopened_from`: the close it undid, whose summary names
  the rule when a rule closed it, or null when no close is on record.
  `mark_feedback_considered` sets `feedback_considered_at`. The
  run procedure in `core.ts` drives both; the AI-provider feedback review
  (above) reads and marks the same rows.
- **Import prompt:** `import_knowledge` has a session split its own notes into a
  `homelab-services.json` fragment (mechanical host/port facts), `ai` proposals
  (judgment calls) and a stale list. It writes no files.
- **Site data never goes in the repo.** Entries live in `lens.db`; `core.ts` and
  `defaults.ts` are public and stay generic (tests reject non-RFC 5737 IPv4
  literals; GitHub's published SSH range is the one exemption, in the defaults).

### Rule-based auto-triage (`analysis/ruleTriage.ts`, `matchRules.ts`, `runner.ts`)

`ruleTriage.ts` is a pure, zero-I/O module (matching `cidr.ts`/`newEntity.ts`/
`baseline.ts`'s pattern) of rule functions — `tryAdminAuditLoginRule`,
`tryOperationalNoiseRule`, `tryLowSignalCategoryRule`,
`tryReputationBlocklistRule`, `tryHomelabServiceRule`, `tryExposedHostScanRule`,
`tryIgnoredSignatureRule` (`RuleName`: `admin_login`, `operational_noise`,
`low_signal_category`, `reputation_blocklist`, `homelab_service_egress`,
`exposed_host_scan`, `ignored_signature`) — each taking already-computed data
and returning a `TriageVerdict` (`risk_level` always `'low'`) or `null`. A rule
matches only when **every** event backing the finding satisfies it —
completeness is checked via paired `COUNT(*)` SQL queries in `eventQueries.ts`
(`sourceIpEventCounts`/`signatureEventCounts`/`auditCandidateEvents`),
deliberately *not* the `eventsFor*` fetchers (`LIMIT 20`, sized for LLM prompt
context) — a burst of more than 20 events could otherwise let the most recent
20 silently stand in for "every event."

`admin_login` runs for both entity types: for a `source_ip` finding over every
event from that IP (`auditCandidateEvents`), and for an `audit|NNN` signature
finding over every event with that signature (`auditSignatureCandidateEvents`).

`matchRules(deps, finding, sinceIso, untilIso?, allowedRules?)` in
`matchRules.ts` is the query-only evaluator: first match wins, never writes,
returns `{ rule, verdict }` or null. Callers decide what a match means: the
runner's creation pass and the backfill call `closeByRule`, the daily recheck
calls `recheckStillClosed`. Every new finding is offered to the rules; a miss
leaves it `triaging` with a queued request.

**Internal-source restriction (every pass):** a finding carrying
`internal_source` can only be closed by `operational_noise` — enforced inside
`matchRules` itself, so the hourly path, the recheck and the backfill all obey
it. An internal host tripping `admin_login`/`reputation_blocklist`/etc. is the
"possible compromised host talking out" case and must reach the AI (the "same-
pass reopen" test in `runner.test.ts` covers it).

`runRuleTriageBackfill` (`runner.ts`, `POST /api/admin/backfill-rule-triage`,
the `/admin` page; returns `{ checked, closed, byRule }`) re-checks only
`triaging`, non-client findings that were never decided (`last_triaged_at`
NULL) — a finding requeued by a recheck, reopened by `internal_source` or
re-analyzed is waiting because of events after its last decision, so its
creation window is stale. The window comes from the creating trigger
(`backfillWindow`: `repeat_offender` → 14d before `first_seen`; `anomaly` →
the anomaly day; otherwise 24h before `first_seen`), always ending at
`first_seen`: it is stamped with the *detection run time*, at the end of the
live path's scan, so the evidence is *before* it. Getting this window backwards
is a documented past bug — see the `runner.ts` comment above `backfillWindow`
before changing it.

### UniFi tools (`server/src/unifi/`)

`unifi/client.ts` is the UniFi Network API client (`IUnifiClient`). Each
module in `unifi/tools/` registers its tools into a collecting `ToolSink` and
declares a hand-written `<MODULE>_TOOLS_READ_ONLY` map; `allUnifiTools`
collects them (throwing on a tool with no declaration) and
`registerUnifiTools` skips every `readOnly: false` tool unless
`allowWrites`, emitting `readOnlyHint`/`destructiveHint` annotations. Writes
are unregistered rather than refused so a triage session (which reads
attacker-influenced text) never sees them. Tests pin the counts (37 tools, 22
writes) and check every `create_|update_|delete_|block_|unblock_|set_|remove_`
tool is declared a write.

### Optional enrichment (`server/src/enrichment/unifiEnricher.ts`)

`createUnifiEnricher(client)` is a no-op when UniFi isn't configured and
resolves to `null` on any API error rather than throwing — enrichment must
never block the analysis-request flow. `resolveClient(ip)` searches
`stat/alluser` (online and offline) for a matching `ip` or `last_ip` and
returns `{ name: name ?? hostname, network }`; `getFirewallSummary()` is the
firewall rule list as JSON, capped at 8 KB. (The pre-merge MCP-based lookup
never worked: it called `get_client` with an IP, but that tool takes a MAC.)

## Config

All runtime config is env-driven, loaded once in `server/src/config.ts`
(`loadConfig`) — fails fast if `MCP_SECRET` or `DASHBOARD_PASSWORD` is unset,
if they're equal, if `TRUST_PROXY` is `true`, if only one of
`UNIFI_HOST`/`UNIFI_API_KEY` is set, if `LOG_LEVEL` is invalid, if the AI
variables don't fit together (below), or if any pre-merge variable in
`REMOVED_ENV_VARS` is still set (the error names the replacement).

AI (`loadAiConfig`): `AI_PROVIDER` is `openrouter` (needs `AI_API_KEY`; `AI_MODEL`
defaults to `anthropic/claude-haiku-5.5`, `AI_TIMEOUT_MS` to 60000; `AI_BASE_URL`
is an error) or `litellm` (needs `AI_BASE_URL`, `http(s)://`, and `AI_MODEL`;
`AI_API_KEY` optional; timeout 120000). Other `AI_*` without `AI_PROVIDER`, or
any `OPENROUTER_*` with it, fails. With `AI_PROVIDER` unset, the deprecated
`OPENROUTER_API_KEY`/`OPENROUTER_MODEL`/`OPENROUTER_TIMEOUT_MS` still configure
OpenRouter exactly as before. Non-fatal problems go in `config.warnings`, which
`start()` logs and `GET /api/config/warnings` serves to the Admin page's
Configuration warnings card (so they must never carry a secret): the deprecated path, and a LiteLLM `http://` URL to a
non-loopback host with a key. A later version moves `OPENROUTER_*` into
`REMOVED_ENV_VARS`. `HOST` defaults to `127.0.0.1` (not `0.0.0.0`) — widen it
deliberately, never as an accident; this is a LAN tool, never internet-facing.

Auth (`server/src/auth/`, `server/src/api/auth.ts`):
- **Dashboard/REST:** `POST /api/auth/login` checks `DASHBOARD_PASSWORD`
  (constant time) and sets `upt_session`, a stateless signed cookie
  (`<expiryMs>.<HMAC>`, 30 days, `HttpOnly`, `SameSite=Strict`, `Secure` when
  `req.secure`). The HMAC key is `scrypt(password, sessionSecret)`
  with `sessionSecret` 32 random bytes in `lens.db`'s `meta` table: sessions
  survive restarts, a password change logs everyone out, and a captured cookie
  can't be used to guess the password offline. Everything under `/api` except
  `/api/auth/*` requires the cookie (`requireSession`), and every write there
  must be `application/json` (`requireJsonOnWrites`, 415 otherwise). Failed
  logins are rate-limited (10 per 15 minutes; successes don't count).
- **`trust proxy`** is off unless `TRUST_PROXY` names the proxy; never `true`,
  because port 3002 is reachable directly and `X-Forwarded-For` could be forged.
- **`/mcp`:** `Authorization: Bearer <MCP_SECRET>` via `secretEquals`
  (constant time); it ignores the cookie. `/health` and `/ready` are open.
- Router-level tests mount routers on a bare `express()` and skip auth; tests
  through `createApp` sign in with `loginAgent` from `tests/helpers.ts`.

See the README's Environment Variables table for the full list and defaults.

## Agent skills

### Issue tracker

Issues and specs are tracked as GitHub issues on `ianchesal/unifi-power-tools`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. These are for GitHub issues, not the service's own findings triage. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
