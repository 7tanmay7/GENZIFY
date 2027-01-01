#!/usr/bin/env bash
set -euo pipefail

DUMP_FILE="${1:?Usage: restore-test.sh <path-to-dump>}"
: "${RESTORE_TEST_DATABASE_URL:?RESTORE_TEST_DATABASE_URL is required}"

pg_restore --clean --if-exists --no-owner --no-privileges -d "$RESTORE_TEST_DATABASE_URL" "$DUMP_FILE"
psql "$RESTORE_TEST_DATABASE_URL" -c "SELECT count(*) AS table_count FROM information_schema.tables WHERE table_schema = 'public';"
echo "Restore verification passed for $DUMP_FILE"
