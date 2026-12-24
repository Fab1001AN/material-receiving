#!/bin/sh
# Restores a backup into an EMPTY database: sh scripts/restore.sh backups/materials-....dump [backups/photos-....tar.gz]
set -eu
N=$(psql "$DATABASE_URL" -Atc "select count(*) from information_schema.tables where table_schema='public'")
[ "$N" = 0 ] || { echo "The target database is not empty. Nothing was changed."; exit 1; }
pg_restore -d "$DATABASE_URL" --no-owner --exit-on-error "$1"
if [ -n "${2:-}" ]; then P="${PHOTO_DIR:-data/photos}"; mkdir -p "$P"; tar -xzf "$2" -C "$P"; fi
echo "Restored. Items out of balance: $(psql "$DATABASE_URL" -Atc 'select count(*) from v_balance_errors')"
