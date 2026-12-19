#!/bin/bash
# Runs on the hosting account, sent by the GitHub workflow: activate.sh <release id>
# Unpacks ~/veltrix/incoming/<id>.tgz, updates the database, switches to the new release, and goes back if it doesn't answer.
set -euo pipefail
umask 077
id="$1"; [[ "$id" =~ ^[0-9a-f]{7,40}$ ]] || { echo "Bad release id"; exit 1; }
home="${VELTRIX_HOME:-$HOME/veltrix}"; app="${VELTRIX_APP_DIR:-$HOME/veltrix-app}"
shared="$home/shared"; releases="$home/releases"; new="$releases/$id"; pack="$home/incoming/$id.tgz"
[ -f "$shared/.env" ] || { echo "Missing $shared/.env (docs/CPANEL.md, step 3)"; exit 1; }
[ -d "$app" ] || { echo "Missing $app (docs/CPANEL.md, step 4)"; exit 1; }
chmod 600 "$shared/.env"; mkdir -p "$releases" "$shared/uploads"

node="${VELTRIX_NODE:-}"
for n in /opt/alt/alt-nodejs{24,22}/root/usr/bin/node; do [ -z "$node" ] && [ -x "$n" ] && node="$n"; done
[ -n "$node" ] || { echo "Node.js 22 or 24 not found"; exit 1; }
printf '#!/bin/bash\n# Usage: run.sh <jobs|bootstrap|reset-link|migrate> [options]\ncd "%s/current" && exec "%s" --env-file="%s/.env" "bin/$1.cjs" "${@:2}"\n' "$home" "$node" "$shared" > "$home/run.sh"
chmod 700 "$home/run.sh"

previous="$(readlink "$home/current" 2>/dev/null || true)"
if [ "$previous" != "$new" ]; then rm -rf "$new"; mkdir "$new"; tar -xzf "$pack" -C "$new"; fi
touch "$new" # unpacking sets an old date, and the cleanup below goes by date
rm -f "$pack"

# Before switching: migrations only ever add, so the release that's still live keeps working.
# Errors stay on the server: the workflow's log is public when the repository is.
(cd "$new" && "$node" --env-file="$shared/.env" bin/migrate.cjs) > "$shared/deploy.log" 2>&1 || { echo "The database update failed; nothing was switched. Details: ~/veltrix/shared/deploy.log"; exit 1; }

cp "$new/infra/app.js" "$app/app.js"; mkdir -p "$app/tmp"
switch() { ln -sfn "$1" "$home/current.new" && mv -Tf "$home/current.new" "$home/current" && touch "$app/tmp/restart.txt"; }
url="$(sed -n 's/^APP_URL=//p' "$shared/.env" | tr -d "\"'\r" | head -1)"; url="${url%/}"
answers() { for _ in $(seq 1 20); do sleep 3; curl -fsS -m 20 "$url/api/health" 2>/dev/null | grep -q "\"release\":\"$1" && return 0; done; return 1; }

switch "$new"
if ! answers "$id"; then
  echo "The new release doesn't answer at APP_URL. Details: stderr.log in the application folder."
  [ -n "$previous" ] && [ "$previous" != "$new" ] && { switch "$previous"; echo "Went back to $(basename "$previous")."; }
  exit 1
fi
echo "Live: $id"
# Keep the three newest releases, and never remove the live one or the one before it.
ls -1dt "$releases"/*/ | tail -n +4 | sed 's#/$##' | while read -r old; do [ "$old" = "$new" ] || [ "$old" = "$previous" ] || rm -rf "$old"; done
