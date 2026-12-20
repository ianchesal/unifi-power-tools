---
name: UniFi Power Tools
description: "Incumbent dashboard look: neutral shadcn/ui surfaces, one blue accent, status colour, Geist. Due for replacement."
colors:
  background: "oklch(0.145 0 0)"
  foreground: "oklch(0.985 0 0)"
  card: "oklch(0.205 0 0)"
  muted: "oklch(0.269 0 0)"
  muted-foreground: "oklch(0.708 0 0)"
  border: "oklch(1 0 0 / 10%)"
  input: "oklch(1 0 0 / 15%)"
  primary: "oklch(0.623 0.214 259.815)"
  primary-foreground: "oklch(0.985 0 0)"
  critical: "oklch(0.704 0.191 22.216)"
  warning: "oklch(0.828 0.189 84.429)"
  good: "oklch(0.765 0.177 163.223)"
  info: "oklch(0.707 0.165 254.624)"
  chart-2: "oklch(0.75 0.183 55.934)"
  chart-4: "oklch(0.714 0.203 305.504)"
  background-light: "oklch(1 0 0)"
  foreground-light: "oklch(0.145 0 0)"
  card-light: "oklch(1 0 0)"
  muted-light: "oklch(0.97 0 0)"
  muted-foreground-light: "oklch(0.556 0 0)"
  border-light: "oklch(0.922 0 0)"
  primary-light: "oklch(0.546 0.245 262.881)"
  critical-light: "oklch(0.577 0.245 27.325)"
  warning-light: "oklch(0.666 0.179 58.318)"
  good-light: "oklch(0.596 0.145 163.225)"
  info-light: "oklch(0.546 0.245 262.881)"
typography:
  display:
    fontFamily: "'Geist Variable', sans-serif"
    fontSize: "1.875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
    fontFeature: "'tnum'"
  headline:
    fontFamily: "'Geist Variable', sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.556
    letterSpacing: "-0.025em"
  title:
    fontFamily: "'Geist Variable', sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.375
  body:
    fontFamily: "'Geist Variable', sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.429
  label:
    fontFamily: "'Geist Variable', sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.333
  identifier:
    fontFamily: "'Geist Mono Variable', ui-monospace, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.429
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  4xl: "26px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "6": "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
  button-outline:
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
  button-sm:
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "28px"
  badge:
    typography: "{typography.label}"
    rounded: "{rounded.4xl}"
    padding: "2px 8px"
    height: "20px"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
    padding: "16px"
  input:
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    padding: "4px 10px"
    height: "32px"
  tabs-list:
    backgroundColor: "{colors.muted}"
    rounded: "{rounded.lg}"
    padding: "3px"
    height: "32px"
---

# Design System: UniFi Power Tools

## Overview

**Creative North Star: "The Well-Kept Rack"**

A well-kept rack is orderly, labelled and homelab-native. Every unit sits on the same rails, every cable has a tag, and the one amber light is easy to find because the rest is in order. For this dashboard that means density without clutter, strict alignment, and machine identifiers treated as first-class labels.

**Status: incumbent, due for replacement.** This file records the look that ships today: close to stock shadcn/ui (the `radix-nova` style) in neutral greys, with one blue accent and Geist. It is dark by default with a light theme. The North Star is the direction for what comes next; the current look only partly achieves it. Small refinements should match the values here so the dashboard stays consistent until then. A redesign should treat them as evidence, not as rules to preserve.

What already fits the North Star: monospace identifiers, compact 28–32px controls, the findings table, tabular numerals, and colour that mostly means status. What does not: generic card stacks, loose alignment between cards, and little that says "network equipment" rather than "any SaaS dashboard".

**Key Characteristics:**

- Neutral grey surfaces separated by lightness and hairlines, not shadow
- One blue accent, plus four status colours with fixed meanings
- Geist for language, Geist Mono for machine identifiers
- Compact controls and 14px body text
- Very little motion

## Colors

An achromatic grey ramp carries the structure. Blue marks action, and red, amber, green and light blue mark status. Tokens live in `src/index.css`; the dark values are canonical here, and `-light` tokens hold the light theme.

### Primary

- **Link-Light Blue** (`primary`): the main action on a surface, the product mark, sidebar and tab count badges, and focus rings.

### Status

- **Fault Red** (`critical`): high risk, high priority, "Back after you closed it", and the Current side of a diff. `destructive` has the same value and is used for errors and destructive actions.
- **Caution Amber** (`warning`): medium risk, medium priority, and the Recheck tag.
- **Healthy Green** (`good`): low risk, syslog listening, and the Proposed side of a diff.
- **Notice Blue** (`info`): the AI queue and recommended actions. In the light theme it equals `primary`; in the dark theme it is lighter.

### Neutral

- **Rack Black** (`background`): the page.
- **Panel Grey** (`card`): cards, the sidebar, popovers and the finding drawer.
- **Rail Grey** (`muted`): tab tracks, skeletons, inline code, secondary buttons and selected rows.
- **Label Grey** (`muted-foreground`): subtitles, timestamps, secondary text and icons.
- **Hairline** (`border`, `input`): dividers and control outlines.

### Charts

Categories take `chart-1` to `chart-5` in order. In the dark theme, 1, 3 and 5 equal `info`, `good` and `warning`; only orange (`chart-2`) and violet (`chart-4`) are distinct. Violet also marks rule decisions in the history timeline.

### Named Rules

**The Label Beside the Light Rule.** A status colour always comes with words, such as "Medium risk" or "Syslog listening". Colour is never the only signal.

**The 4.5:1 Rule.** Text meets a contrast ratio of at least 4.5:1 against what is actually behind it, including its own tint.

### Known gaps

These pairs ship today and fail the 4.5:1 Rule. Badge ratios are measured on a card.

| Pair | Theme | Ratio |
|---|---|---|
| Warning text on its 10% tint | Light | 2.9 |
| Good text on its 10% tint | Light | 3.3 |
| Critical text on its 10% tint (also the destructive button) | Light | 4.0 |
| Warning text on a card | Light | 3.2 |
| Good text on a card | Light | 3.7 |
| Muted text on muted | Light | 4.3 |
| Sidebar count badge (primary on its 15% tint) | Both | 4.0–4.1 |
| Primary button label | Dark | 3.6 |

Colour meaning also slips in three places:

- A priority of 5 or 6 is red in its badge but orange in the severity chart.
- KPI icons for AI queue and Closed keep their colour even when there is nothing to report.
- Chart categories reuse status colours, so a green line can look like "healthy".

## Typography

**Body Font:** Geist Variable (with sans-serif)
**Identifier Font:** Geist Mono Variable (with ui-monospace, monospace)

Both are bundled with the app, with no third-party font requests. Geist has no separate display face here: hierarchy comes from weight, small size steps and grey.

### Hierarchy

- **Display** (600, 30px, 1.2, tabular): KPI numbers only.
- **Headline** (600, 18px, 1.556): the page title in the sticky header.
- **Title** (500, 16px, 1.375): card titles. A finding's verdict uses the same size at 600; chart titles drop to 14px.
- **Body** (400, 14px, 1.429): almost everything, including table cells. Longer verdict text loosens to 1.625.
- **Label** (500, 12px, 1.333): badges. Timestamps and KPI sub-lines use the same size at 400. Small section labels such as "Recommended action" are uppercase with 0.025em tracking.
- **Identifier** (400, 14px, or 12px in tables): IPs, MACs, signatures, entry ids and the triage command.

### Named Rules

**The Cable Tag Rule.** Anything the operator might copy, grep or match against the UniFi console is set in Geist Mono. Human language, including client names in the findings table, is Geist.

## Layout

A fixed sidebar (256px, or 48px when collapsed to icons) sits beside a fluid content column. It starts expanded at 1024px and wider. A sticky page header holds the title, subtitle, page controls, search and refresh.

- **Page padding:** 16px, rising to 24px from 768px.
- **Between sections:** 24px on Overview, 16px on Findings and Playbook.
- **Inside cards:** 16px. KPI tiles use 20px by 16px, so their text sits 4px to the right of the cards below.
- **Between controls:** 8–12px.
- **KPI row:** one column, two from 640px, four from 1280px.
- **Trend charts and playbook entries:** one column, then three and two respectively from 1024px.
- **Findings table:** Summary and Status columns hide below 768px, and the status badges move under the entity so no signal is lost.
- **Finding drawer:** a right-hand sheet, at most 576px wide. Below 768px it becomes a bottom drawer up to 90% of the viewport height.
- **Width:** content has no maximum, except Admin at 768px.

## Elevation & Depth

Depth is tonal. Page, panel and control are separated by lightness steps and a 1px ring, and resting surfaces cast no shadow. Shadows appear only on things that float.

In the light theme page and card are both white, so the ring alone separates them.

### Shadow Vocabulary

- **Card ring** (`0 0 0 1px` of `foreground` at 10%): cards, dialogs and menus.
- **Active tab** (`0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)`): the selected tab.
- **Menu** (`0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)`): selects and dropdowns.
- **Sheet** (`0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)`): the finding drawer.
- **Chart tooltip** (`0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)`): chart hover details.

Modal surfaces sit over a 10% black scrim with a 4px backdrop blur. The sticky header is 85% opaque with an 8px blur.

### Motion

Motion is limited to state changes: 100ms fades and 95% zooms for menus and dialogs, 200ms for the sheet and sidebar, 150ms colour transitions on hover, and rolling digits on KPI numbers. Toasts and KPI digits follow the reduced-motion setting through their libraries; the menus, dialogs, sheet, sidebar and loading blocks do not.

## Shapes

Corners are soft and scale with the size of the object: 6–8px for small controls, 10px for standard controls, 14px for cards and dialogs, and full pills for badges and counts. Borders are always 1px. The one exception is the 2px left edge on the recommended action callout. A dashed border marks a finding that is still waiting.

Icons are Lucide outlines at 16px, usually in Label Grey. Each entity type has a fixed icon: fingerprint for a signature, globe for a source IP, monitor for a client.

## Components

### Buttons

Compact and flat, with a one-pixel press.

- **Shape:** 10px radius at 32px high; 8px radius at 28px high. The small size is the most common in pages.
- **Primary:** blue fill with near-white text, for the one main action. Hover drops the fill to 80%.
- **Outline:** hairline border over a faint fill, for most actions.
- **Secondary, ghost, destructive:** grey fill, no fill, and red text on a red tint. Destructive is never a solid red.
- **States:** focus shows a 3px ring at 50% plus a solid border. Active moves down 1px. Disabled is 50% opacity.

### Badges

Small pills with a hairline border, a 10% tint and text in the same colour.

- **Tones:** critical, warning, good and muted, defined once in `src/lib/tone.ts`.
- **Risk** is written out ("High risk"). **Priority** is compact ("P6").
- **Count badges** are blue on a 15% blue tint in navigation and Proposals, and grey on the Findings tabs.

### Cards

Flat panels with a 14px radius, a 1px ring and 16px padding. Linked KPI tiles lighten slightly on hover. A card with actions gets a footer strip with a top border and a half-strength muted fill.

### Inputs

32px high, 10px radius, hairline border and a faint fill. Focus matches buttons. Errors turn the border and ring red, with the message below in red.

### Navigation

The sidebar lists four pages with 16px icons and 14px labels. The current page gets a Rail Grey fill. Its footer holds syslog health, theme and sign out. Tabs are a grey track with a raised active segment.

### Findings table

The densest surface, and the closest to the North Star. Rows are separated by hairlines, and the whole row opens the finding by click, Enter or Space. The open finding's row keeps a Rail Grey fill.

### Finding drawer

Reads top to bottom as identity, verdict, actions, then evidence. The recommended action is a blue-tinted callout, the full reasoning is collapsed, and History and Raw events are tabs. The history timeline is a vertical rule with dots coloured by who acted: blue for AI, violet for a rule, green for a human, grey for the system.

### Loading, empty and error states

Loading shows pulsing grey blocks. Empty is one centred line of grey text. Errors are one line of red text naming what failed. Results of actions appear as toasts at the bottom right.

## Do's and Don'ts

### Do:

- **Do** match these values in small fixes, so the dashboard stays consistent until it is redesigned.
- **Do** set IPs, MACs, signatures and commands in Geist Mono.
- **Do** pair every status colour with words.
- **Do** check new text against 4.5:1 in both themes, including text on its own tint.
- **Do** use the shared tones in `src/lib/tone.ts` and the tokens in `src/index.css`.
- **Do** use tabular numerals wherever numbers are compared or change in place.

### Don't:

- **Don't** treat the stock shadcn/ui look as brand identity. A redesign may replace its colours, type, shapes and layout.
- **Don't** copy the pairs listed under Known gaps into new work.
- **Don't** use a status colour as decoration.
- **Don't** put shadows on resting surfaces.
- **Don't** add a second styling system or a separate stylesheet beside Tailwind and `src/index.css`.
