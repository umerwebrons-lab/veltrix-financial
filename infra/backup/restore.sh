#!/bin/sh
# Restores a backup into an EMPTY database and an EMPTY uploads folder. It never overwrites anything.
# Usage: restore.sh <backup name>, for example 20270101T020000Z
set -eu
umask 077

DIR="${BACKUP_DIR:-/backups}"
UPLOADS="${UPLOADS_DIR:-/data/uploads}"
NAME="${1:?Which backup? Pass its folder name}"
SRC="$DIR/$NAME"
[ -d "$SRC" ] || { echo "No backup called $NAME in $DIR" >&2; exit 1; }

(cd "$SRC" && sha256sum -c SHA256SUMS)
TABLES=$(psql -XAtc "SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema')")
[ "$TABLES" = "0" ] || { echo "This database already has $TABLES tables. Restore into a new, empty one." >&2; exit 1; }
mkdir -p "$UPLOADS"
[ -z "$(ls -A "$UPLOADS")" ] || { echo "$UPLOADS isn't empty. Restore into an empty folder." >&2; exit 1; }

pg_restore --no-owner --no-privileges --exit-on-error --single-transaction --dbname="${PGDATABASE:?}" "$SRC/database.dump"
tar -xzf "$SRC/uploads.tar.gz" -C "$UPLOADS"
# The app and the worker run as user 1001.
[ "$(id -u)" != "0" ] || chown -R 1001:1001 "$UPLOADS"
echo "Restored $NAME: $(psql -XAtc 'SELECT count(*) FROM organizations') organizations, $(psql -XAtc 'SELECT count(*) FROM invoices') invoices, $(find "$UPLOADS" -type f | wc -l) files"
