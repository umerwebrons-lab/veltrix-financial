#!/bin/sh
# Backs up the database and the uploaded documents, checks the result, then removes old backups.
# Connection: the usual PGHOST, PGDATABASE, PGUSER, PGPASSWORD.
set -eu
umask 077

DIR="${BACKUP_DIR:-/backups}"
UPLOADS="${UPLOADS_DIR:-/data/uploads}"
KEEP="${BACKUP_KEEP_DAYS:-30}"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
TMP="$DIR/.partial-$STAMP"

case "$KEEP" in ''|*[!0-9]*) echo "BACKUP_KEEP_DAYS must be a number" >&2; exit 1 ;; esac
mkdir -p "$TMP"
trap 'rm -rf "$TMP"' EXIT

# The database first: every document it mentions already exists by the time the files are copied.
pg_dump --format=custom --no-owner --no-privileges --file="$TMP/database.dump"
pg_restore --list "$TMP/database.dump" | grep -q "TABLE DATA public organizations" || { echo "The dump has no data in it" >&2; exit 1; }
tar -czf "$TMP/uploads.tar.gz" -C "$UPLOADS" .
tar -tzf "$TMP/uploads.tar.gz" > /dev/null
(cd "$TMP" && sha256sum database.dump uploads.tar.gz > SHA256SUMS)

mv "$TMP" "$DIR/$STAMP"
trap - EXIT
echo "Backup $STAMP finished: $(du -sh "$DIR/$STAMP" | cut -f1)"

# Only reached after a good backup, so a broken one never pushes out the last good one.
find "$DIR" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*T[0-9]*Z' -mtime "+$KEEP" -exec rm -rf {} +
