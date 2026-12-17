#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must be set}"
: "${S3_BUCKET:?S3_BUCKET must be set}"
: "${S3_ENDPOINT:?S3_ENDPOINT must be set}"

TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
BACKUP_FILE="/tmp/backup-${TIMESTAMP}.sql.gz"

echo "[backup] Starting PostgreSQL dump at ${TIMESTAMP}"
pg_dump "${DATABASE_URL}" | gzip > "${BACKUP_FILE}"

OBJECT_KEY="backups/db/backup-${TIMESTAMP}.sql.gz"
echo "[backup] Uploading to s3://${S3_BUCKET}/${OBJECT_KEY}"
aws s3 cp "${BACKUP_FILE}" "s3://${S3_BUCKET}/${OBJECT_KEY}" \
  --endpoint-url "${S3_ENDPOINT}" \
  --storage-class STANDARD_IA

rm -f "${BACKUP_FILE}"
echo "[backup] Done — ${OBJECT_KEY}"

# Prune backups older than 30 days
echo "[backup] Pruning backups older than 30 days"
CUTOFF=$(date -u -d "30 days ago" +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || date -u -v-30d +"%Y-%m-%dT%H:%M:%SZ")
aws s3 ls "s3://${S3_BUCKET}/backups/db/" \
  --endpoint-url "${S3_ENDPOINT}" \
  | awk '{print $4}' \
  | while read -r key; do
      FILE_DATE=$(echo "$key" | grep -oP '\d{8}T\d{6}Z' || true)
      if [[ -n "$FILE_DATE" && "$FILE_DATE" < "${CUTOFF//-/}" ]]; then
        echo "[backup] Deleting old backup: $key"
        aws s3 rm "s3://${S3_BUCKET}/backups/db/$key" --endpoint-url "${S3_ENDPOINT}"
      fi
    done

echo "[backup] Pruning complete"
