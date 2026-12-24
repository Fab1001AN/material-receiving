#!/bin/sh
# Saves the database and photos, and keeps 30 days. Needs pg_dump. Copy the backup folder to another place as well.
set -eu
DIR="${BACKUP_DIR:-backups}"; STAMP=$(date +%Y-%m-%d_%H%M%S); mkdir -p "$DIR"
pg_dump "$DATABASE_URL" -Fc -f "$DIR/$STAMP.partial"; mv "$DIR/$STAMP.partial" "$DIR/materials-$STAMP.dump"
P="${PHOTO_DIR:-data/photos}"; if [ -d "$P" ]; then tar -czf "$DIR/photos-$STAMP.tar.gz" -C "$P" .; fi
find "$DIR" -type f \( -name 'materials-*.dump' -o -name 'photos-*.tar.gz' \) -mtime +30 -delete
echo "Backup saved: $DIR/materials-$STAMP.dump"
