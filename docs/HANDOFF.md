# Handover

_Written 2026-12-22 for the next Claude Code session. Read this first, then `PROGRESS.md`. The repository is public: keep server names, e-mail addresses, real domains and invoice data out of it._

## Where things stand
M1 to M5 are finished, and so are the dashboard, logo and account features. Everything is on `main`, and its GitHub checks pass. **Nothing is deployed.**

Work in progress: going live on the owner's cPanel shared hosting (Namecheap), updated from GitHub. The workflow `.github/workflows/deploy-cpanel.yml` tests, packs and rehearses an installation on every push. Its deploy step is off until the repository variable `CPANEL_DEPLOY` is `on`. Steps: `CPANEL.md`.

## Waiting for the owner
Don't decide these for them:
1. **Database:** the host's PostgreSQL is 10.23, too old. Suggested: Neon's free plan, which means financial data is stored with Neon. Alternative: a VPS (`DEPLOYMENT.md`). Not answered. If Neon, first check that the hosting account can connect to it.
2. **Make the repository private?** Suggested, not answered. On a free GitHub plan it limits Actions minutes and may remove required reviewers.
3. In cPanel: the subdomain with SSL, SSH access, and whether Setup Node.js App offers version 22.
4. SMTP details, and Cloudflare keys for AI reading (optional).

The first launch needs the owner's explicit approval. Secrets go into GitHub's or the server's settings, entered by the owner, never into the chat or the repository.

## Decisions the owner has made
- Reuse the SubscriptionOS code base. Brand: "Veltrix Financial Operations", wordmark "veltrix.", light theme only, no navy and gold (`DESIGN_SYSTEM.md`).
- Free models and free or open-source software only. No paid software or integrations. Free AI services that keep or train on the data were rejected (`AI_STRATEGY.md`).
- Every invoice they add is already paid, so it never shows as pending, due or overdue (`FINANCIAL_RULES.md` 17).
- Development and tests use the embedded PGlite database.
- Don't ask again for what's already given: document assumptions and go on. Do ask before destructive operations, major architecture changes, external financial integrations and deployments.
- Never guess financial details, use made-up data in tests, and don't say something works without testing it.

## Continue on the same computer
Pull, then run `npm install --legacy-peer-deps` if packages changed. `.env.local` and `.data/` are still there but aren't in Git. They hold the local settings and the owner's own test data: don't delete, reset or commit them. Start the database, app and worker as in the README.

## Continue on another computer
Clone and follow the README. This starts with an empty database. To bring the local data along, the owner has to copy both `.data/` and `.env.local` themselves, privately and with the database stopped. Without the original `APP_ENCRYPTION_KEY`, existing authenticator codes stop working.

## Practical notes
- Windows: Git Bash turns arguments starting with `/` into file paths. On a computer with little memory run `npx vitest run --maxWorkers=2`.
- Browser tests: build, start the app and the database, then `bash scripts/e2e.sh` for all flows, or `bash scripts/e2e.sh account-flow` for one. Each run creates new made-up organizations in the local database. The e-mail test needs the app started with `SMTP_URL=smtp://127.0.0.1:2525`, and `E2E_SMTP_PORT=2525` for the script.
- After a rebuild, restart the app. `next start` warns about `output: standalone`; that's harmless locally.
- Direct scripts against the local database need `prepare: false, fetch_types: false`.

## Not verified
The real hosting account, the Docker stack, a real mail provider, live AI calls, and backups on cPanel (none are set up there yet; arrange them before real data goes in).
