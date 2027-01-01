#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/genzify-${TIMESTAMP}.dump"

: "${DATABASE_URL:?DATABASE_URL is required}"
mkdir -p "$BACKUP_DIR"

pg_dump --format=custom --no-owner --no-privileges --file="$OUT_FILE" "$DATABASE_URL"
echo "Backup written to $OUT_FILE"
