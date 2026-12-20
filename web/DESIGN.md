---
name: "UniFi Power Tools"
description: "Graphite navigation, white panels, and each verdict beside its measured results."
colors:
  background: "#ececeb"
  foreground: "#17191c"
  card: "#ffffff"
  muted: "#e7e7e6"
  muted-foreground: "#55595f"
  border: "#d6d7d8"
  input: "#b4b7bb"
  primary: "#2c3036"
  primary-foreground: "#ffffff"
  sidebar: "#2c3036"
  sidebar-foreground: "#eceef0"
  critical: "#b3261e"
  warning: "#943f00"
  good: "#17663f"
  info: "#3a5a7c"
  band: "#c9cdd2"
  track: "#f1f1f1"
  background-dark: "#111213"
  foreground-dark: "#eaebec"
  card-dark: "#1a1c1e"
  muted-dark: "#2b2e31"
  muted-foreground-dark: "#adb1b6"
  border-dark: "#313437"
  input-dark: "#4a4e53"
  primary-dark: "#d9dde2"
  primary-foreground-dark: "#17191c"
  sidebar-dark: "#1b1e22"
  sidebar-foreground-dark: "#eceef0"
  critical-dark: "#ff9c94"
  warning-dark: "#ffb573"
  good-dark: "#7fd6a6"
  info-dark: "#a9c4e0"
  band-dark: "#4a5057"
  track-dark: "#26292c"
typography:
  display:
    fontFamily: "'Public Sans Variable', sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.333
  finding:
    fontFamily: "'Red Hat Mono Variable', ui-monospace, monospace"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.25
  headline:
    fontFamily: "'Public Sans Variable', sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.375
  body:
    fontFamily: "'Public Sans Variable', sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.429
  result:
    fontFamily: "'Red Hat Mono Variable', ui-monospace, monospace"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.5
  identifier:
    fontFamily: "'Red Hat Mono Variable', ui-monospace, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.429
rounded:
  sm: "4.8px"
  md: "6.4px"
  lg: "8px"
  xl: "11.2px"
  "4xl": "20.8px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "36px"
  button-outline:
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "36px"
  badge:
    typography: "{typography.body}"
    rounded: "{rounded.4xl}"
    padding: "2px 8px"
    height: "20px"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
    padding: "20px"
  sidebar:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.sidebar-foreground}"
    width: "208px"
---

# Design System: UniFi Power Tools

## Overview

**Creative North Star: "The Well-Kept Rack"**

A well-kept rack is orderly, labelled and easy to read at a glance. The dashboard applies that to one job: judging a verdict. It borrows the layout of a lab report, where each result sits beside its usual range and only the unusual ones are flagged, so the operator can check the evidence without opening anything else.

The borrowing stops at the layout. There are no medical words, paper textures or costume, and the tone stays calm: a finding is something to check, not an alarm.

**Key Characteristics:**

- Graphite navigation beside pale grey pages and white panels
- A verdict and its measurements side by side, with actions directly beneath
- One flag colour, orange, for results above their usual range
- Public Sans for language, Red Hat Mono for identifiers and results
- Nothing hidden behind tabs or drawers on a finding

## Colors

Neutral greys carry the structure and graphite marks action. Tokens live in `src/index.css`. The light values are canonical here, and `-dark` tokens hold the dark theme.

### Primary

- **Graphite** (`primary`, `sidebar`): the main action, the navigation, focus rings and the chosen finding. The navigation stays dark in both themes.

### Status

- **Fault Red** (`critical`): high risk, high priority, a problem with the service, and the Current side of a diff. `destructive` has the same value.
- **Flag Orange** (`warning`): a result above its usual range, medium risk, and the Recheck tag.
- **Healthy Green** (`good`): low risk, blocked events, and the Proposed side of a diff.
- **Notice Blue** (`info`): links to references and AI steps in the history.

### Neutral

- **Bench Grey** (`background`): the page.
- **Panel** (`card`): everything that is read.
- **Tint** (`muted`): the "What to do" box, tab tracks and secondary fills.
- **Label Grey** (`muted-foreground`): secondary text.
- **Hairline** (`border`, `input`): dividers and control outlines.
- **Usual Band** (`band`, `track`): the usual range and the bar it sits on.

### Named Rules

**The Label Beside the Light Rule.** A status colour always comes with words, such as "High" or "Medium risk". Colour is never the only signal.

**The 4.5:1 Rule.** Text meets a contrast ratio of at least 4.5:1 against what is actually behind it, including its own tint. The status, neutral, button and navigation pairs measure 4.67 or more in both themes.

**The Only High Is Flagged Rule.** Results below or slightly above usual are named in plain text. Only a clear spike is orange.

## Typography

**Body Font:** Public Sans Variable (with sans-serif)
**Identifier Font:** Red Hat Mono Variable (with ui-monospace, monospace)

Both are bundled with the app, with no third-party font requests.

### Hierarchy

- **Display** (600, 24px, 1.333): "Nothing needs you".
- **Finding** (600, 20px, 1.25, mono): the identifier across the top of a finding.
- **Headline** (600, 18px, 1.375): the verdict and the page title.
- **Body** (400, 14px, 1.429): everything else. Longer text loosens to 1.625. Section headings use the same size at 600.
- **Result** (600, 16px, 1.5, mono): measured values in the results table.
- **Identifier** (400, 14px, 1.429, mono): IPs, MACs, signatures, ports and commands.

Nothing is set smaller than 14px, except the labels on bar charts. There are no uppercase labels.

### Named Rules

**The Cable Tag Rule.** Anything the operator might copy, grep or match against the UniFi console is set in Red Hat Mono. Human language is Public Sans.

## Layout

A fixed 208px sidebar (48px when collapsed) sits beside a fluid content column under a sticky page header.

- **Page padding:** 16px, rising to 24px from 768px. Sections are 16px apart.
- **Finding:** the identifier across the top, the verdict at 5 of 12 columns and the results at 7 from 1024px, then the actions. Reasoning, history and events follow in three columns. Everything stacks below 1024px.
- **Today:** the findings that need the operator as a short row of buttons, with the first one open below.
- **Results table:** the range bar hides below 640px. The value, usual range and flag always stay.
- **Findings table:** Summary and Status hide below 768px, with status badges moving under the entity. Activity hides below 640px.

## Elevation & Depth

Depth is tonal: white panels on a grey page, with a 1px ring. Resting surfaces cast no shadow. Menus, dialogs and chart tooltips float with a soft shadow.

### Motion

Motion is limited to state changes of 100 to 200ms. All of it stops when the operator asks for reduced motion.

## Shapes

Controls have 8px corners, panels 11px, and badges are full pills. Borders are 1px. A dashed border marks something still open: a finding waiting for AI, or activity since the verdict.

Icons are Lucide outlines at 16px. Each entity type has a fixed icon: fingerprint for a signature, globe for a source IP, monitor for a client.

## Components

### Results table

Each row is a measurement: its value, a bar showing the value as a mark against its usual band, the usual range in figures, and a flag in words. Without 7 days of history the range columns are left out and one line says why. A range is never invented.

### Since the verdict

A dashed box under the results. It states how many events have arrived and whether any IPS alerts were not blocked. It never says whether they support the verdict, because the dashboard has no AI to judge that.

### Buttons

Graphite fill for the one main action, hairline outline for the rest. 36px high in a finding's actions, 32px or 28px elsewhere. Focus shows a 3px ring.

### Badges

Pills with a hairline border, a 10% tint and text in the same colour, from the shared tones in `src/lib/tone.ts`. Risk is written out; priority is compact ("P5").

### Navigation

Today, Findings, Trends, Playbook and Admin, with plain counts. The footer holds syslog health, theme and sign out.

### Nothing needs you

An empty list is only good news if the service is working. This panel shows when the last event arrived, what is waiting for AI and what was closed, and says not to rely on it when events are not arriving.

### Loading, empty and error states

Loading shows pulsing blocks. Errors are one line naming what failed and what to do. Results of actions appear as toasts.

## Do's and Don'ts

### Do:

- **Do** put evidence beside the claim it supports.
- **Do** set IPs, MACs, signatures, ports and results in Red Hat Mono.
- **Do** pair every status colour with words.
- **Do** check new text against 4.5:1 in both themes, including text on its own tint.
- **Do** use the shared tones in `src/lib/tone.ts` and the tokens in `src/index.css`.

### Don't:

- **Don't** judge a verdict in the interface. State what was counted.
- **Don't** flag a drop or a small rise.
- **Don't** hide a finding's evidence behind a tab, drawer or disclosure.
- **Don't** use lab or medical words, or alarmist security styling.
- **Don't** put shadows on resting surfaces.
- **Don't** add a second styling system or stylesheet beside Tailwind and `src/index.css`.
