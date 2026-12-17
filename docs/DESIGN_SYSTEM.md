# Design System

Brand (fixed): wordmark **veltrix.** · primary #4F46E5 · secondary #2563EB · success #10B981 · canvas #F8FAFC · sidebar #FFFFFF · ink #0F172A · Manrope (headings) · DM Sans (UI) · JetBrains Mono (technical identifiers only). Light theme only.

## Concept: ledger precision
The interface keeps **paid**, **owed** and **expected** visibly distinct:
- Paid (verified money moved) = solid emerald `success`
- Owed (approved invoices) = solid indigo `primary`
- Expected (forecast renewals) = hatched blue outline (`.hatch-forecast`), never solid
- Overdue = rose `danger`

The one bold element is the dashboard **cash horizon** (45 days paid ← today → 45 days expected). Everything else stays quiet.

## Tokens (`src/app/globals.css` `@theme`)
Colors: `canvas surface ink ink-2 muted faint line line-soft wash`, `primary(-hover|-soft)`, `secondary(-soft)`, `success(-ink|-soft)`, `warning(-ink|-soft)`, `danger(-ink|-soft)`.
Radius by hierarchy: `--radius-control` 6px (inputs/buttons), `--radius-panel` 10px (panels). Shadow only on popovers (`--shadow-pop`).
Type scale (px): 12 meta · 13–13.5 UI/body · 15 panel titles · 22 auth titles · 26 page titles / figures (Manrope 800, -0.03em).

## Rules
- Money: `<Money amount currency />` (tabular numerals, ISO code, exact decimal formatting), right-aligned in tables.
- Identifiers (invoice numbers, references): `<Mono>`.
- Status words come only from `StatusBadge` (one vocabulary everywhere).
- Sentence case. No all-caps eyebrows, no arrows in button labels, no decorative gradients.
- Empty states say what to do next; errors say what happened and how to fix it.
- Focus ring 2px primary; respects reduced motion; responsive to 360px (sidebar becomes a drawer below 1024px).

## Components
`components/ui/primitives.tsx` (Wordmark, Button, ButtonLink, Input, Select, Textarea, Field, FormError, Panel, PanelHeader, PageHeader, EmptyState, Mono) · `table.tsx` · `status.tsx` · `money.tsx` · `components/shell/*` · `components/dashboard/CashHorizon.tsx`.
