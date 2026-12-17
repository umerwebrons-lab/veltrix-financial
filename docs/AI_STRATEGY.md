# AI Strategy

## 1. Development model routing (Claude Code)

What this environment actually supports (checked 2026-12-18):
- Main session model: chosen by the developer (`/model`). There is no automatic per-task routing.
- Subagents (`Agent` tool) accept a `model` override: `haiku`, `sonnet`, `opus`, `fable`.
- `.claude/agents/*.md` frontmatter can pin a model per agent type.

Practical manual strategy:

| Task class | Examples | Model |
|---|---|---|
| Lightweight | CSS tweaks, copy, docs, formatting, simple CRUD pages | `haiku` subagent or a cheap main-session model |
| Medium | Components, API routes, queries, forms, routine tests, page restyles | `sonnet` subagent |
| High | Schema, reconciliation, recurrence rules, security, FX, concurrency, critical debugging | Main session (strongest model) |

Rules:
- Delegate only clearly isolated work (one page, one module, with a written contract). Never delegate money, authz or schema changes.
- Don't switch models for trivial complexity differences.
- Prefer deterministic tools (tsc, eslint, vitest, drizzle-kit, grep) over AI reasoning.

## 2. Runtime invoice pipeline (cost-ordered)

**Owner decision (2026-12-18): free stack.**
- Stages 1, 2 (PDF text + rules, vendor templates learned from human-confirmed invoices, local tesseract.js OCR) and 5 (human review) are always on, at $0.
- LLM stages use **Cloudflare Workers AI free allocation** (10,000 neurons/day, hard stop on the free plan, so no surprise bills).
  Verified 2026-12-18 from Cloudflare docs: zero data retention for standard inference, and Customer Content is never used for training.
  Light: `@cf/qwen/qwen3-30b-a3b-fp8` (~18 neurons per invoice). Advanced: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (~115 neurons per invoice).
  Do not enable AI Gateway logging or caching (that would store content).
- Budget guard tracks neurons per day per org; at the free cap, documents go to `awaiting_budget` or human review.
- Free hosted AI tiers that may retain or train on data (e.g. free Gemini, OpenRouter free models) are **not allowed**.
- Alternatives behind the same provider interface: `ollama` (self-hosted) or `anthropic` (paid).


```
upload → hash → cache hit? ──yes──> reuse extraction (same org only)
                 │no
Stage 1 pdf text layer + rule parser + learned vendor template ──confident──> validate (Zod) → review/auto-fill
   │ no/insufficient text
Stage 2 OCR (tesseract.js, local) → rule parser ──confident──> validate
   │ still missing required fields
Stage 3 light LLM — only if AI_PROVIDER set (Cloudflare qwen3-30b-a3b), strict JSON schema ──confident──> validate
   │ ambiguity flags (multi-invoice, credits, FX, contradictory periods)
Stage 4 stronger LLM — only if AI_PROVIDER set (Cloudflare llama-3.3-70b) ──> validate
   │ anything still uncertain
Stage 5 human review: original doc + fields + uncertainty highlights
```

- Required fields: vendor, invoice number, invoice date, total, currency.
- Every stage records an `ai_usage_events` row (provider, model, task, document, duration, tokens, cost, status, retries, error).
- The budget guard runs **before** each paid call. If the daily or monthly limit is hit, the document is queued (`awaiting_budget`) or sent to human review, and the limit is never exceeded.
- Cache key: `(organization_id, sha256, pipeline_version)`. The cache is never shared across organizations.
- Invoice text is untrusted. It's passed as data, never as instructions, and the output must validate against the schema or it is discarded.
- Nothing is guessed: unresolved fields stay empty and get flagged.

Providers sit behind `src/lib/ai/provider.ts`. Models are configured per stage via env/settings, not hardcoded.
