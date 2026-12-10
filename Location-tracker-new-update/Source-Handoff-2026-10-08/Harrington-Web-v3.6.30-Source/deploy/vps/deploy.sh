#!/usr/bin/env bash
# Deploy a release with automatic rollback.
#   sudo bash deploy.sh /path/to/Harrington-Web-v3.6.30-Source   (a source folder)
# Builds into /opt/harrington/releases/<timestamp>, switches the "current"
# link, restarts, and checks /api/health. If the new release is not healthy
# within 60 seconds the previous release is restored.
set -euo pipefail

SOURCE="${1:?Usage: deploy.sh <source-folder>}"
APP_ROOT=/opt/harrington
STAMP="$(date +%Y%m%d-%H%M%S)"
RELEASE="$APP_ROOT/releases/$STAMP"
PREVIOUS="$(readlink -f "$APP_ROOT/current" 2>/dev/null || true)"

echo "==> Copy source to $RELEASE"
mkdir -p "$RELEASE"
rsync -a --delete \
  --exclude node_modules --exclude .next --exclude dist --exclude '.env*' \
  --exclude 'storage' --exclude '*.log' --exclude tests --exclude 'deploy/vps/*.local' \
  "$SOURCE"/ "$RELEASE"/
chown -R harrington:harrington "$RELEASE"

echo "==> Install and build (as the app user)"
sudo -u harrington bash -c "cd '$RELEASE' && npm ci --no-audit --no-fund && npm run build"
sudo -u harrington bash -c "cd '$RELEASE' && npm prune --omit=dev --no-audit --no-fund" || true
ln -sfn "$APP_ROOT/shared/storage" "$RELEASE/storage"

echo "==> Back up the database before switching"
/usr/local/bin/harrington-backup || { echo "Backup failed; aborting deploy."; exit 1; }

echo "==> Switch and restart"
ln -sfn "$RELEASE" "$APP_ROOT/current"
systemctl restart harrington-crm

healthy=0
for _ in $(seq 1 30); do
  sleep 2
  if curl -fsS --max-time 5 http://127.0.0.1:3000/api/health | grep -q '"ok":true'; then healthy=1; break; fi
done

if [[ "$healthy" != 1 ]]; then
  echo "!! New release is not healthy. Recent log:"
  journalctl -u harrington-crm -n 40 --no-pager || true
  if [[ -n "$PREVIOUS" && -d "$PREVIOUS" ]]; then
    echo "==> Rolling back to $PREVIOUS"
    ln -sfn "$PREVIOUS" "$APP_ROOT/current"
    systemctl restart harrington-crm
  fi
  exit 1
fi

echo "==> Healthy. Keeping the 5 newest releases."
ls -1dt "$APP_ROOT"/releases/* | tail -n +6 | xargs -r rm -rf
curl -fsS http://127.0.0.1:3000/api/health; echo
