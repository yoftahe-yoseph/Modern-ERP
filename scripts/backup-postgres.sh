#!/usr/bin/env bash
# Automated PostgreSQL Backup Script for Enterprise ERP (Phase 2+ Self-Hosted Deployments)
# Usage:
#   POSTGRES_HOST=localhost POSTGRES_USER=erp_app POSTGRES_DB=enterprise_erp ./scripts/backup-postgres.sh
# Restore example:
#   gunzip -c backups/erp_2026-11-26T000000Z.sql.gz | psql -h localhost -U erp_app -d enterprise_erp

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
POSTGRES_HOST="${POSTGRES_HOST:-localhost}"
POSTGRES_PORT="${POSTGRES_PORT:-5432}"
POSTGRES_USER="${POSTGRES_USER:-erp_app}"
POSTGRES_DB="${POSTGRES_DB:-enterprise_erp}"

mkdir -p "$BACKUP_DIR"
TIMESTAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
OUTPUT_FILE="${BACKUP_DIR}/erp_${TIMESTAMP}.sql.gz"

echo "[backup] Starting pg_dump for database '${POSTGRES_DB}'..."
pg_dump \
  --host="$POSTGRES_HOST" \
  --port="$POSTGRES_PORT" \
  --username="$POSTGRES_USER" \
  --format=plain \
  --no-owner \
  --no-privileges \
  "$POSTGRES_DB" | gzip -9 > "$OUTPUT_FILE"

sha256sum "$OUTPUT_FILE" > "${OUTPUT_FILE}.sha256"
echo "[backup] Created ${OUTPUT_FILE} ($(du -h "$OUTPUT_FILE" | cut -f1))"

# Prune backups older than retention window
find "$BACKUP_DIR" -type f -name 'erp_*.sql.gz*' -mtime "+${RETENTION_DAYS}" -delete
echo "[backup] Pruned backups older than ${RETENTION_DAYS} days."
