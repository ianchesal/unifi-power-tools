---
version: 1
slug: "src-pages-overviewpage-tsx"
primary_target: "src/pages/TodayPage.tsx"
related_targets: ["src/pages/FindingsPage.tsx","src/findings/FindingView.tsx"]
---

# Dashboard redesign: Lab results

Mode: Operate. Scope: the whole web app, plus one read-only server endpoint. Confirmed by Ian 2026-12-20.

## Job and audience
A UniFi self-hoster on a desktop or laptop, about once a day, usually with zero to three findings. They decide whether each AI verdict is right, act on it, and leave.

## Outcome
The operator can agree or disagree with a verdict from one screen, without opening a tab, expanding a section or leaving the page. Today the AI judges on counts, history and context the dashboard never shows.

## Structure
- Today (`/`): opens on the first finding that needs the operator, with the others in a short list. Replaces Overview.
- Finding page (`/findings/:id`): replaces the drawer. Same component as Today.
- Findings (`/findings`): the searchable table of everything.
- Trends (`/trends`): the charts, moved off the home page.
- Playbook, Admin, sign-in, command palette: same jobs, new look.
- Existing links keep working.

## Finding page, top to bottom
1. Identifier, priority, why it was flagged, recheck and "Back after you closed it" marks.
2. Verdict beside results. Left: risk, summary, recommended action, why now, entries relied on. Right: the results table.
3. The operator's actions, always visible, with the note field inline.
4. Full reasoning, history and raw events, open on the page.

Results "as the AI saw them" stay separate from activity since the verdict.

## States
- Nothing needs you: syslog state, last event, what was closed, what still waits on AI.
- No usual range yet: one plain line, then the addresses and ports involved. Never invent a range.
- Waiting on AI, closed by a rule, reopened with no recommendation, recheck before and after, old verdict with no stored evidence, evidence failed to load, syslog down, UniFi not configured.

## Boundaries
- One read-only evidence endpoint with tests. No database changes, no new write actions. The firewall summary is never sent.
- Only unusually high values are flagged, matching `isAnomalous`.
- Usual range: the previous 14 days of daily counts for the same finding, needing at least 7 days of history.
- The dashboard has no AI of its own, so it states facts and never judges whether new activity supports a verdict.
- Refused: medical decoration, unfamiliar controls, alarm styling for routine noise.
- Both themes stay. Text meets 4.5:1. Tablet must work; phone is best effort.

## Direction contract
- **THESIS:** A verdict is only as good as the results beside it. Refuses the tile-and-chart monitoring home page.
- **OWN-WORLD:** Graphite navigation, warm-neutral grey page, white panels, hairline rules, Public Sans with Red Hat Mono for identifiers and results. Orange appears only on flags and risk.
- **STORY:** The operator sees what was flagged, reads the verdict, checks each result against its usual range, then decides.
- **FIRST VIEWPORT:** 200px graphite navigation; a short finding list; one large panel with the identifier across the top, the verdict at five twelfths, the results table at seven twelfths, and the actions directly beneath.
- **FORM:** Lab results sheet, first on the grounded list, chosen by Ian over the assigned card. seed:ff400ee729e9fd33
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

## Reference
Approved mock-up, graphite option: https://claude.ai/artifact/23GmU17XdmtypgzYGzLjUM
