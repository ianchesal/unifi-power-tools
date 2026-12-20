# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Primary: the operator.** Anyone who self-hosts this service for their own UniFi gateway, usually on a homelab. They run the network, can act in the UniFi console, and are comfortable with Docker and Claude Code. Strangers setting it up for the first time count as much as the maintainer, so first-run, unconfigured and empty states matter as much as daily use.

**The visit:** a short check at a desktop or laptop, about once a day, usually after a Claude Code triage run. The job is to see whether anything needs them, act on it, review pending playbook proposals, and leave.

There is one operator role and one shared dashboard password. There are no user accounts or permission levels.

## Product Purpose

UniFi Power Tools receives a UniFi gateway's security events, turns them into *findings*, and closes as many as it can without the operator. What is left is a short **Needs attention** list, where each item says what to do in the UniFi console and why.

The dashboard is where the operator sees that list, records decisions, audits what was closed on their behalf, and controls the site knowledge the AI relies on.

Success means:

- The operator can tell quickly whether anything needs them, and an empty list can be trusted.
- Every closed finding keeps its reason, who closed it, and its history.
- A finding that comes back explains what changed since the last decision.
- Corrections make later triage better, through playbook changes the operator approved.

## Positioning

Code-driven rules close the mechanical findings. The rest are judged by the operator's own Claude Code session over MCP, with real event context. The service has no LLM access and needs no LLM API key.

What it learns about a network is a set of readable entries. The AI can only propose changes to them; nothing changes until the operator approves it.

## Operating Context

- **Pipeline:** gateway syslog (CEF over UDP) → events → scheduled heuristics → findings → rules → AI queue → closed or Needs attention.
- **Triage runs elsewhere.** The operator starts it in Claude Code with a slash command, or on a schedule. The dashboard shows the queue and offers the command to copy; it cannot run the analysis itself. Findings can wait a day or more between runs.
- **Fixes happen elsewhere.** Recommended actions are text for the operator to carry out in the UniFi console. The dashboard never changes UniFi configuration.
- **Areas:** Overview, Findings (with a linkable finding drawer), Playbook, Admin, and a command palette.
- **Deployment:** one container on the LAN, never exposed to the internet.

## Capabilities and Constraints

**Finding lifecycle.** `triaging` (waiting on rules or AI), `attention` (the operator should do or verify something), `closed` (by `rule`, `ai`, `human` or `system`). Triaging findings are read-only. Reopening a closed finding requires a note, because that note feeds later playbook proposals.

**Finding entities.** A source IP, an event signature, or a client (a LAN host known only by name and MAC). Client and IP findings for the same host are deliberately not merged.

**Safety signals the UI must never hide:**

- risk level
- recheck, and "back after you closed it"
- whether the shown recommendation is still current, or a human decided after it
- which playbook entries a verdict relied on
- which active playbook entries are shipped defaults rather than operator-backed
- AI queue size and age, so an unanalyzed finding never looks handled
- whether syslog ingest is working

**Optional configuration.** The UniFi API, trusted admin names and the homelab services registry may each be unset. The dashboard must still make sense without them.

**Untrusted text.** Event text (signatures, hostnames, payload fields) can be influenced by an attacker. Always present it as data.

**Public repository.** Site data such as real addresses, hostnames, port forwards and VPN endpoints never goes in code, fixtures, screenshots or docs. Use demo data and RFC 5737 addresses.

**Responsive scope.** Desktop and laptop come first. It must not break on a tablet; phone is best effort.

**Terminology.** Use the product's words: finding, trigger, needs attention, triaging, closed, recheck, playbook, entry, proposal, retire, relied on, backfill. "Lens" is an internal code name and does not belong in the UI.

## Brand Commitments

- Name: **UniFi Power Tools** (`unifi-power-tools` for the package, image and MCP entry).
- Independent project: do not imply it is made or endorsed by Ubiquiti.
- Voice in existing copy: plain, specific and calm. It says what happened and what to do next.

## Evidence on Hand

- Demo-data screenshots in `../docs/images/`: `dashboard.png`, `finding-drawer.png`, `command-palette.png`, `playbook.png`.
- Product and setup documentation: `../README.md`.
- Lifecycle and triage rationale: `../docs/superpowers/specs/2026-11-25-findings-triage-redesign-design.md`.
- Current UI rationale and the features that must survive: `../docs/superpowers/specs/2026-11-28-ui-overhaul-design.md`.
- Test fixtures with representative data: `tests/fixtures/`.
- There are no testimonials, user counts or comparative benchmarks. Do not invent any.

## Product Principles

1. **Earn the empty list.** Needs attention holds only what needs the operator, and quiet must never be confused with broken, unconfigured or unanalyzed.
2. **Every verdict shows its work.** Who decided, why, on what evidence, and what it relied on are always reachable.
3. **The operator has the last word.** The AI proposes and recommends; changes to site knowledge need approval, and any close can be undone.
4. **Serve the daily check.** Prefer fewer clicks, less scrolling and higher density over decoration. Motion must not slow triage down.
5. **Make sense on someone else's network.** Assume no knowledge of the maintainer's setup, and have unconfigured states name the next step.

## Accessibility & Inclusion

Sensible basics, with no formal standard to audit against: everything works from the keyboard, text has readable contrast in both the dark and light themes, and controls have labels.
