#!/usr/bin/env bash
# Sauvegarde quotidienne MongoDB avec rétention de 14 jours.
# Exemple crontab (tous les jours à 03h00) :
# 0 3 * * * /chemin/vers/Vext-platform/scripts/backup-mongo.sh >> /var/log/vext-mongo-backup.log 2>&1

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vext-mongo}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

if [ -z "${MONGO_URI:-}" ] && [ -f "$ROOT_DIR/apps/backend/.env" ]; then
  MONGO_URI="$(grep -E '^MONGO_URI=' "$ROOT_DIR/apps/backend/.env" | head -n1 | cut -d'=' -f2-)"
fi

if [ -z "${MONGO_URI:-}" ]; then
  echo "[backup-mongo] Erreur: MONGO_URI introuvable." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
ARCHIVE="$BACKUP_DIR/vext_${STAMP}.archive.gz"

mongodump --uri="$MONGO_URI" --archive="$ARCHIVE" --gzip
find "$BACKUP_DIR" -name "vext_*.archive.gz" -type f -mtime +"$RETENTION_DAYS" -delete

echo "[backup-mongo] OK: $ARCHIVE"
