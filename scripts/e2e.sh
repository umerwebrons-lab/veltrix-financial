#!/bin/bash
# Runs the browser tests against the app on :3000, with new made-up organizations. Usage: bash scripts/e2e.sh [flow...]
set -euo pipefail
cd "$(dirname "$0")/.."
T=$(date +%s)
tok() { npm run -s bootstrap -- --org "E2E $1" --slug "e2e-$1-$T" --email "$1-$T@e2e.test" | grep -oE '/invite/[^ ]+' | head -1 | sed 's#/invite/##'; }
export E2E_EMAIL="on-$T@e2e.test" E2E_DASHBOARD_SLUG="e2e-dash-$T" E2E_DASHBOARD_EMAIL="dash-$T@e2e.test" E2E_ACCOUNT_EMAIL="acc-$T@e2e.test"
E2E_INVITE_TOKEN=$(tok on); E2E_FINANCE_INVITE_TOKEN=$(tok fin); E2E_DOCS_INVITE_TOKEN=$(tok doc); E2E_RENEWALS_INVITE_TOKEN=$(tok ren)
E2E_ANALYTICS_INVITE_TOKEN=$(tok an); E2E_DASHBOARD_INVITE_TOKEN=$(tok dash); E2E_ACCOUNT_INVITE_TOKEN=$(tok acc)
export E2E_INVITE_TOKEN E2E_FINANCE_INVITE_TOKEN E2E_DOCS_INVITE_TOKEN E2E_RENEWALS_INVITE_TOKEN E2E_ANALYTICS_INVITE_TOKEN E2E_DASHBOARD_INVITE_TOKEN E2E_ACCOUNT_INVITE_TOKEN
npx playwright test "$@"
