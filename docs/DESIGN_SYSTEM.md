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
`components/ui/primitives.tsx` (LogoMark, Wordmark, Logo, Button, ButtonLink, Input, Select, Textarea, Field, FormError, Panel, PanelHeader, PageHeader, EmptyState, Mono) · `table.tsx` · `status.tsx` · `money.tsx` · `components/shell/*` · `components/dashboard/CashHorizon.tsx` · `components/charts/ColumnChart.tsx` (columns over time, server-rendered, value on hover and focus, always next to a table) · `components/forms/DialogAction.tsx` (form in a dialog, for table rows).

Anything absolutely positioned inside a table (such as `sr-only`) stays inside `Table`'s positioned wrapper; otherwise it widens the page on phones.

## Motion and 3D
- One short entrance per page (`(app)/template.tsx`), growth for anything that shows an amount (`rise`, `grow-x`, `reveal`), feedback on press. Nothing loops inside the app; only the sign-in scene moves by itself. `prefers-reduced-motion` turns all of it off.
- 3D charts are CSS 3D, no library: `SpendLandscape` (months as blocks, drag to turn, "Flat" for exact comparison) and `SpendRing` (12-month breakdown). Heights are linear, values are text, readable on hover and focus, and the same numbers are in Reports. Keep planes from crossing: browsers split them and drop pieces.
- Breakdown colours, checked for colour blindness on white: `#4F46E5 #0D9488 #D97706 #DB2777 #0284C7`, grey for "Everything else". Cost up = amber, cost down = emerald, always with a sign and a reason.
- Panels use `--shadow-panel`; hovering a primary button uses `--shadow-lift`.

## Logo
The mark is a V with one solid arm (paid) and one in three instalments (to come); the top one is green because it's settled. It's the same solid and hatched language the charts use.

- In the app use `Logo` (mark and name), `LogoMark` or `Wordmark`, never an image file. Sidebar: mark with name and organization. Sign-in pages: `Logo`. Phone top bar, missing pages and errors: `LogoMark`.
- Files: `public/brand/icon.svg` (master), `mark.svg` (without the tile, for light backgrounds), `icon-192/512.png`, `icon-maskable-512.png`, `logo.png` (README), `src/app/{icon.svg,favicon.ico,apple-icon.png}`. If the drawing changes, change `LogoMark` and all of these.
- Keep clear space of a quarter of the mark around it, don't go below 16px, don't recolor, outline, tilt or add a gradient.
- E-mails use the PNG beside the name as text, because mail clients don't show SVG and often block images.
