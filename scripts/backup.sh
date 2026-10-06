#!/usr/bin/env bash
# Voice Notes backup: consistent PostgreSQL dump + media archive.
# Usage: ./scripts/backup.sh <output-dir>
# Requires: pg_dump (or docker), tar. Media and DB are snapshotted back-to-back;
# quiesce processing (docker compose stop worker) for a strictly consistent pair.
set -euo pipefail

OUT_DIR="${1:?usage: backup.sh <output-dir>}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

echo "==> PostgreSQL dump"
if docker compose ps postgres >/dev/null 2>&1 && docker compose ps --status running postgres | grep -q postgres; then
  docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-voicenotes}" "${POSTGRES_DB:-voicenotes}" \
    > "$OUT_DIR/db-$STAMP.sql"
else
  pg_dump "${DATABASE_URL:?DATABASE_URL required without compose}" > "$OUT_DIR/db-$STAMP.sql"
fi

echo "==> Media archive"
if docker compose ps --status running postgres | grep -q postgres; then
  docker compose exec -T postgres true # no-op keeps compose context obvious
  docker run --rm -v voicenotes_mediadata:/data -v "$OUT_DIR":/out alpine \
    tar czf "/out/media-$STAMP.tar.gz" -C /data .
else
  tar czf "$OUT_DIR/media-$STAMP.tar.gz" -C "${MEDIA_ROOT:-/var/lib/voicenotes/media}" .
fi

echo "==> Backup complete: $OUT_DIR/db-$STAMP.sql + $OUT_DIR/media-$STAMP.tar.gz"
echo "    NOTE: provider credentials are encrypted (AES-256-GCM) in the DB dump;"
echo "    restoring requires the SAME VN_CREDENTIAL_MASTER_KEYS."
