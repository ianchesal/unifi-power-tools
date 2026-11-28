# Dashboard UI overhaul

**Date:** 2026-11-28
**Status:** draft, awaiting approval
**Scope:** `web/` only. No server, API or schema changes.

## Why

The dashboard works but looks and feels like a homelab project: a top bar of
links, one long scrolling page, stacked cards that grow in place, inline error
lines, and 1,128 lines of hand-written CSS. The operator (Ian) wants it to look
and behave like a professional product, and has handed every design decision to
the builder. Success: it reads as a polished ops tool at first glance, and
day-to-day triage (see what needs me, act on it, check the playbook) takes fewer
clicks and less scrolling than today.

## Goals

- A real app shell: persistent sidebar navigation, page routing, consistent
  page headers.
- Base components from shadcn/ui (Radix underneath), replacing every
  hand-built button, pill, tab, modal, input and card.
- Findings browsable as a table (search, filter, sort, page) with details in a
  side drawer instead of in-place expansion.
- A ⌘K command palette for navigation and common actions.
- Toasts for action results instead of inline error/success lines.
- Animated KPI numbers.
- Dark theme by default, light theme available, both done properly via tokens.
- Every current feature still works (inventory below).

## Non-goals

- No backend, API, auth or data-model changes. If a design idea needs a new
  endpoint, it is out of scope for this pass.
- No new analysis features or new data shown that the API doesn't already
  return.
- No mobile-first redesign. It must be usable on a laptop and not broken on a
  tablet; phone layout is best effort (sidebar collapses to a sheet).
- No Magic UI, no ShitUI/RareUI: decorative/marketing components, wrong fit for
  an ops tool. (Ian agreed.)

## Anti-goals (a failure even if it works)

- Decorative motion that slows triage down. Animation is limited to
  NumberFlow on KPIs, drawer/dialog transitions, and toast entry.
- Losing information density: the findings table must show more findings per
  screen than today's cards, not fewer.
- Two styling systems living side by side at the end. `index.css`'s bespoke
  classes are deleted, not kept alongside Tailwind.
- A UI that hides safety signals the current one shows (risk level, "back after
  you closed it", recheck tag, relied-on playbook entries, default-entry marks).

## Constraints

- React 19, Vite 8, TypeScript; keep Recharts (shadcn's chart component wraps it).
- Tailwind v4 (required by shadcn) via `@tailwindcss/vite`.
- shadcn components are copied into `web/src/components/ui/` (shadcn CLI,
  `components.json`), owned by the repo.
- Libraries: shadcn/ui + Radix, `sonner` (toasts), `vaul` (drawer; shadcn's
  Drawer is built on it), `cmdk` (shadcn's Command is built on it),
  `@number-flow/react`, `lucide-react` (shadcn's icon set; replaces
  `icons.tsx`).
- Routing: `react-router` (data-less, `BrowserRouter`). Server already serves
  the SPA fallback for unknown paths, so `/findings`, `/findings/:id` etc. work
  with no server change. Existing URLs `/`, `/playbook`, `/playbook#entry-N`,
  `/admin` keep working.
- Same-origin `fetch` via the existing `api.ts` (JSON-on-writes, 401 handling)
  stays as is.
- Lint stays oxlint; `npm run build` (tsc + vite) must pass.

## Approaches considered

- **A. Re-skin in place:** same layout, swap parts. Cheapest, but keeps the
  homelab layout. Rejected: doesn't meet the goal.
- **B. App shell + redesign (chosen):** sidebar, router, findings table +
  drawer, command palette, toasts, themed. Ian picked B.
- **C. A, one screen at a time with old CSS coexisting:** safest to ship
  incrementally, but inconsistent in between, and the app is small enough that
  it buys nothing. Rejected.

## Design

### Shell

```
┌────────────┬──────────────────────────────────────────────┐
│ ◆ Power    │ Overview                 [24h|7d|30d] ⌘K ⟳  │
│   Tools    ├──────────────────────────────────────────────┤
│            │                                              │
│ ▣ Overview │                 page content                 │
│ ⚑ Findings 3│                                             │
│ ☰ Playbook 2│                                             │
│ ⚙ Admin    │                                              │
│            │                                              │
│ ● Syslog   │                                              │
│   listening│                                              │
│ ◐ Theme    │                                              │
│ ⎋ Sign out │                                              │
└────────────┴──────────────────────────────────────────────┘
```

- shadcn `Sidebar` (collapsible to icons; becomes a sheet on narrow screens).
- Nav badges: Findings = attention count, Playbook = pending proposals.
- Footer of the sidebar: ingest health (from `/health`, same three states as
  today's status pill), theme toggle, sign out.
- Page header: title, optional subtitle, page-specific controls on the right,
  a ⌘K hint button, and a refresh button.
- Refresh: a single app-level refresh signal (context) replaces prop-drilled
  `refreshKey`. Pages subscribe. Builder's call whether that's a tiny context
  or a data-fetching library; no auto-polling added in this pass.

### Overview (`/`)

1. **KPI row** (4 shadcn Cards): Needs attention, AI queue, Closed 7d, Events
   24h. Values animate with NumberFlow. Same sub-lines as today (oldest queued
   age; rule/AI/human split; % vs prior day). Cards for attention and queue
   link to the Findings page with the right tab.
2. **Needs attention** panel: the top attention findings (compact rows: risk
   badge, entity, headline, age), "View all" → Findings. Clicking a row opens
   the finding drawer. Empty state: "Nothing needs your attention."
3. **AI queue** callout (only when the queue is non-empty): count, oldest age,
   the triage command with a copy button (Sonner toast "Copied"/"Couldn't
   copy"). When empty: one muted line with last analysis time, as today.
4. **Trends**: range toggle (shadcn ToggleGroup, 24h/7d/30d) in the page
   header; events-over-time full width, then top signatures / top source IPs /
   severity in a 3-column grid. Re-styled with shadcn `ChartContainer` and
   theme tokens; same data and endpoints.

### Findings (`/findings`, `/findings/:id`)

- Tabs: **Needs attention** · **Triaging** · **Closed**, each with a count
  (from `/api/findings-summary` and the list totals). Tab in the URL
  (`?tab=`).
- Toolbar: search box (server-side `q`, debounced), "Closed by" filter on the
  Closed tab (rule/AI/human/system), page controls (server `limit`/`offset`,
  20 per page). Search and filters in the URL.
- shadcn Table (TanStack Table is the builder's call if sorting needs it;
  server already sorts attention by severity). Columns: priority/severity,
  entity (name + mono key + type icon), latest headline/summary, risk, status
  detail (closed-by, recheck tag, "back after you closed it"), last activity.
- Row click opens the **finding drawer** (right-side Sheet/Vaul drawer) and
  sets `/findings/:id` so a finding is linkable; closing returns to the list
  with filters intact.

**Finding drawer** contents (everything the cards show today):
- Identity (`FindingIdentity` content), severity, triggers.
- Latest analysis: risk badge, source + time, summary as headline,
  recommended action callout, why-now, "back after you closed it" marker,
  relied-on playbook entries (links to `/playbook#entry-N`), full reasoning
  (Collapsible). The stale-recommendation rule (`humanDecidedAfter`) is kept
  exactly.
- Reopened-without-analysis state with the reopen note.
- Actions, by status, matching today's: attention → Handled, Not a concern
  (each opens a note field, optional note), Re-analyze when no current
  recommendation; closed → "This was wrong" (reopen; note required, placeholder
  "What did the AI or rule get wrong?", `POST /api/findings/:id/reopen`) and
  Re-analyze. Triaging → no actions (read-only; it is waiting on rules/AI). Results go to Sonner toasts; failures toast the API
  error message and the list reloads.
- Raw events: a tab or section in the drawer (replaces `EventsModal`).
- History timeline (`HistoryTimeline` content) as a vertical timeline.

### Playbook (`/playbook`)

- Tabs: **Proposals** (pending count badge) · **Entries** · **Change log** ·
  **Registry**. Default tab: Proposals if any are pending, else Entries.
  `/playbook#entry-N` switches to Entries (or the retired section) and scrolls
  to and highlights the entry, as today.
- Proposals: Cards with the change shown as a before/after diff (keep
  today's `ProposalChange` logic), evidence findings (open the finding
  drawer), accept / accept-with-edits / reject. Accept-with-edits uses a
  Dialog with the entry form.
- Entries: "Add entry" button → Dialog with the form; entries as a list of
  Cards or a compact table with Edit/Retire in a row dropdown menu; the
  ` (default)` mark shown as a Badge on active default entries only; retired
  entries in a collapsed section.
- Change log: a table (date, action, entry, proposed by, decision).
- Registry: read-only table (IP, host, services); empty state names
  `HOMELAB_SERVICES_PATH` as today.

### Admin (`/admin`)

- Card per maintenance action. Today: rule-triage backfill, with a confirm
  AlertDialog, a running state on the button, and the result as a small
  table by rule (same labels) plus a toast.

### Login

- Centered shadcn Card: product mark, password field, submit, error shown in
  the form (not a toast). Rate-limit (429) and unreachable-server messages kept.

### Command palette (⌘K / Ctrl+K)

shadcn `CommandDialog` (cmdk). Groups:
- **Navigate:** Overview, Findings (each tab), Playbook (each tab), Admin.
- **Actions:** Refresh, Copy triage command, Toggle theme, Run rule-triage
  backfill (goes to Admin and opens its confirm dialog — never runs directly),
  Sign out.
- **Findings:** search as you type against `/api/findings?q=` across
  attention and triaging (plus closed, limited), selecting one opens its
  drawer.
- **Playbook entries:** filtered client-side from the loaded playbook; select
  → `/playbook#entry-N`.

### Visual system

- shadcn "new-york" style, neutral/zinc base, one accent colour (blue), CSS
  variable tokens for both themes; status colours as tokens: critical (red),
  warning (amber), good (green), info (blue), used for risk and severity
  badges and chart series.
- Inter (or system UI stack) for text; a mono font for IPs, MACs, signatures
  and the triage command.
- Theme stored in `localStorage`, defaulting to dark; respects nothing else
  (no OS-follow) unless the builder finds it free with the chosen approach.

## Feature inventory that must survive

Health pill states; playbook pending badge; range toggle; 4 KPIs and their
sub-lines; 4 charts; queue strip (count, oldest, copy command, expandable list
of queued findings with recheck tag, last-analysis line when empty); attention
cards (all fields and actions above, per-card error survives reload); closed
list (closed-by filter, search, pagination with step-back when the last page
empties, reopen/this-was-wrong with note); events modal; history timeline;
playbook (pending proposals with diff and evidence, accept/edit/reject, add
entry, edit/retire entry, retired list auto-open for a linked retired entry,
change log, registry, `#entry-N` deep link); admin backfill with per-rule
result; login with 401 → login redirect and 429 message; sign out.

## Calls made in review (builder's-eye pass)

- Triaging findings get a read-only drawer: today they have no actions.
- The palette's finding search is capped (e.g. 8 results) and debounced;
  closed findings appear after open ones.
- The queue strip's expandable list becomes the Triaging tab; the Overview
  callout links to it instead of expanding in place.
- Per-card "error survives reload" becomes a toast, which also survives the
  reload; the orphan-failure line (finding vanished after a failed action)
  becomes a toast naming the finding id.

## Left to the builder

- Whether to add TanStack Table and/or a fetching library (TanStack Query) —
  pick whichever keeps the code smallest.
- Exact column set and widths; drawer width; which shadcn blocks to start from.
- Whether the finding drawer is shadcn `Sheet` (Radix Dialog) or `Drawer`
  (Vaul). Requirement: Vaul is used somewhere it fits (e.g. the drawer on
  narrow screens).
- Order of work, as long as the end state has no leftover bespoke CSS.
- Tests: the web workspace has none today; adding a small vitest + Testing
  Library setup for the trickier logic (stale recommendation, closed-list
  page step-back, deep links) is encouraged but not required.
