#!/usr/bin/env bash
# Consistent MySQL backup (no table locks), 14 days kept. Installed by
# setup-ubuntu.sh as /usr/local/bin/harrington-backup and run daily by cron.
set -euo pipefail
ENV_FILE=/opt/harrington/shared/.env.local
DEST=/opt/harrington/shared/backups
get() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2-; }
DB_NAME="$(get DB_NAME)"; DB_USER="$(get DB_USER)"; DB_PASSWORD="$(get DB_PASSWORD)"; DB_HOST="$(get DB_HOST)"
FILE="$DEST/${DB_NAME}-$(date +%Y%m%d-%H%M%S).sql.gz"
mkdir -p "$DEST"
MYSQL_PWD="$DB_PASSWORD" mysqldump --single-transaction --quick --routines --no-tablespaces \
  -h "${DB_HOST:-127.0.0.1}" -u "$DB_USER" "$DB_NAME" | gzip -6 >"$FILE.part"
# A dump that does not end with the completion marker is incomplete.
if ! zcat "$FILE.part" | tail -1 | grep -q "Dump completed"; then
  echo "$(date -Is) backup INCOMPLETE: $FILE"; rm -f "$FILE.part"; exit 1
fi
mv "$FILE.part" "$FILE"
chmod 600 "$FILE"
find "$DEST" -name "${DB_NAME}-*.sql.gz" -mtime +14 -delete
# Feeds the admin "Verified backup" readiness check.
sed -i "s|^BACKUP_LAST_VERIFIED_AT=.*|BACKUP_LAST_VERIFIED_AT=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)|" "$ENV_FILE"
echo "$(date -Is) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"
