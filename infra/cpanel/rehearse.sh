#!/bin/bash
# Plays a cPanel account on this (Linux) machine: first install, an update, a broken release that must roll back, cron jobs.
# Needs ./release.tgz and an empty PostgreSQL in DATABASE_URL. Used by the GitHub workflow; touches only a temporary folder.
set -euo pipefail
export VELTRIX_HOME="$(mktemp -d)/veltrix" VELTRIX_NODE="$(command -v node)"; export VELTRIX_APP_DIR="$VELTRIX_HOME-app"
here="$(cd "$(dirname "$0")" && pwd)"; pack="$PWD/release.tgz"; url=http://127.0.0.1:3100
mkdir -p "$VELTRIX_HOME"/{shared,incoming} "$VELTRIX_APP_DIR/tmp"
cat > "$VELTRIX_HOME/shared/.env" <<ENV
DATABASE_URL=$DATABASE_URL
DATABASE_POOL_MAX=3
APP_ENCRYPTION_KEY=$(openssl rand -base64 32)
APP_URL=$url
STORAGE_DIR=$VELTRIX_HOME/shared/uploads
JOBS_MODE=cron
ENV
# The host's part: start app.js, and start it again whenever tmp/restart.txt is touched.
( seen=""; pid=""; trap '[ -n "$pid" ] && kill $pid 2>/dev/null' EXIT
  while sleep 0.5; do now="$(stat -c %y "$VELTRIX_APP_DIR/tmp/restart.txt" 2>/dev/null || true)"
    if [ "$now" != "$seen" ]; then seen="$now"; [ -n "$pid" ] && { kill $pid 2>/dev/null; wait $pid 2>/dev/null; } || true
      (cd "$VELTRIX_APP_DIR" && exec env -u DATABASE_URL PORT=3100 node app.js) >> "$VELTRIX_APP_DIR/stderr.log" 2>&1 & pid=$!; fi; done ) &
host=$!; trap 'kill $host 2>/dev/null || true' EXIT
ship() { cp "${2:-$pack}" "$VELTRIX_HOME/incoming/$1.tgz"; bash -s -- "$1" < "$here/activate.sh"; }
live() { curl -fsS "$url/api/health" | grep -q "\"release\":\"$1\"" || { echo "FAILED: expected release $1"; curl -sS "$url/api/health"; tail -30 "$VELTRIX_APP_DIR/stderr.log"; exit 1; }; }
fail() { echo "FAILED: $1"; exit 1; }

echo "== first install"; ship aaaaaaa || { cat "$VELTRIX_HOME/shared/deploy.log" "$VELTRIX_APP_DIR/stderr.log"; exit 1; }; live aaaaaaa
curl -fsS "$url/login" | grep -q "Sign in to Veltrix" || fail "sign-in page"
curl -fsS "$url/brand/icon-192.png" -o /dev/null; curl -fsS "$url/api/health/ready" | grep -q '"ready":true' || fail "not ready"
"$VELTRIX_HOME/run.sh" bootstrap --org "Rehearsal" --slug rehearsal --email owner@example.test | grep -q "$url/invite/" || fail "bootstrap"
"$VELTRIX_HOME/run.sh" jobs --any-hour | grep -q '"failed":0' || fail "jobs"
(cd "$VELTRIX_HOME/current/bin" && node -e 'Promise.all(["@napi-rs/canvas","tesseract.js","unpdf"].map(async (p) => { require(p); await import(p); })).then(() => console.log("libraries load"))') || fail "a library is missing"
echo keep > "$VELTRIX_HOME/shared/uploads/keep.txt"

echo "== update"; ship bbbbbbb; live bbbbbbb
echo "== broken release"; broken="$(mktemp -d)"; tar -xzf "$pack" -C "$broken"; echo 'process.exit(1)' > "$broken/server.js"; tar -czf "$broken.tgz" -C "$broken" .
if ship ccccccc "$broken.tgz"; then fail "a broken release was accepted"; fi
for _ in $(seq 1 20); do curl -fsS "$url/api/health" >/dev/null 2>&1 && break; sleep 1; done; live bbbbbbb
echo "== older versions are cleaned up"; ship ddddddd; ship eeeeeee; live eeeeeee
[ "$(ls "$VELTRIX_HOME/releases" | wc -l)" -le 4 ] || fail "old releases pile up"
[ "$(cat "$VELTRIX_HOME/shared/uploads/keep.txt")" = keep ] || fail "uploads were touched"
[ "$(stat -c %a "$VELTRIX_HOME/shared/.env")" = 600 ] || fail ".env can be read by others"
echo "Rehearsal passed."
