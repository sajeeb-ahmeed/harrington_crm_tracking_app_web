#!/usr/bin/env bash
# One-time VPS preparation for Harrington CRM (Ubuntu 22.04 / 24.04).
# Run as root:   sudo bash setup-ubuntu.sh crm.example.com admin@example.com
# Safe to re-run: every step checks before changing anything.
set -euo pipefail

DOMAIN="${1:?Usage: setup-ubuntu.sh <domain> <letsencrypt-email>}"
EMAIL="${2:?Usage: setup-ubuntu.sh <domain> <letsencrypt-email>}"
APP_ROOT=/opt/harrington
KIT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "==> System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg nginx mysql-server certbot python3-certbot-nginx ufw chrony logrotate jq

echo "==> Node.js 22 LTS"
if ! command -v node >/dev/null || [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node --version

echo "==> Accurate clock (attendance times come from the server clock)"
systemctl enable --now chrony
timedatectl set-ntp true || true

echo "==> Firewall: only SSH, HTTP and HTTPS are reachable"
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable

echo "==> MySQL: local connections only"
if ! grep -q "^bind-address\s*=\s*127.0.0.1" /etc/mysql/mysql.conf.d/mysqld.cnf 2>/dev/null; then
  sed -i 's/^bind-address.*/bind-address = 127.0.0.1/' /etc/mysql/mysql.conf.d/mysqld.cnf || true
fi
cat >/etc/mysql/mysql.conf.d/harrington.cnf <<'CNF'
[mysqld]
# Many employees checking in at once: avoid long lock waits; the app retries deadlocks.
innodb_lock_wait_timeout = 15
max_connections = 200
character-set-server = utf8mb4
collation-server = utf8mb4_unicode_ci
CNF
systemctl restart mysql

echo "==> Application user and folders"
id harrington >/dev/null 2>&1 || useradd --system --create-home --home-dir "$APP_ROOT" --shell /usr/sbin/nologin harrington
mkdir -p "$APP_ROOT/releases" "$APP_ROOT/shared/storage/uploads" "$APP_ROOT/shared/backups" /var/www/certbot
if [[ ! -f "$APP_ROOT/shared/.env.local" ]]; then
  cp "$KIT_DIR/env.vps.example" "$APP_ROOT/shared/.env.local"
  DB_PASS="$(openssl rand -base64 30 | tr -d '/+=' | cut -c1-32)"
  SECRET="$(openssl rand -base64 48 | tr -d '\n')"
  sed -i "s|^DB_PASSWORD=.*|DB_PASSWORD=${DB_PASS}|; s|^SESSION_SECRET=.*|SESSION_SECRET=${SECRET}|; s|^ALLOWED_ORIGINS=.*|ALLOWED_ORIGINS=https://${DOMAIN}|" "$APP_ROOT/shared/.env.local"
  mysql <<SQL
CREATE DATABASE IF NOT EXISTS harrington_crm CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'harrington'@'localhost' IDENTIFIED BY '${DB_PASS}';
ALTER USER 'harrington'@'localhost' IDENTIFIED BY '${DB_PASS}';
GRANT ALL PRIVILEGES ON harrington_crm.* TO 'harrington'@'localhost';
FLUSH PRIVILEGES;
SQL
  echo "    Created $APP_ROOT/shared/.env.local with a new database password and session secret."
else
  echo "    $APP_ROOT/shared/.env.local already exists; left unchanged."
fi
chown -R harrington:harrington "$APP_ROOT"
chmod 600 "$APP_ROOT/shared/.env.local"

echo "==> Nginx site"
sed "s/crm.example.com/${DOMAIN}/g" "$KIT_DIR/nginx/harrington.conf" >/etc/nginx/sites-available/harrington.conf
ln -sf /etc/nginx/sites-available/harrington.conf /etc/nginx/sites-enabled/harrington.conf
rm -f /etc/nginx/sites-enabled/default
if [[ ! -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]]; then
  # Serve plain HTTP for the certificate challenge first.
  cat >/etc/nginx/sites-available/harrington-bootstrap.conf <<NGX
server { listen 80; listen [::]:80; server_name ${DOMAIN};
  location /.well-known/acme-challenge/ { root /var/www/certbot; }
  location / { return 503; } }
NGX
  ln -sf /etc/nginx/sites-available/harrington-bootstrap.conf /etc/nginx/sites-enabled/harrington.conf
  nginx -t && systemctl reload nginx
  certbot certonly --webroot -w /var/www/certbot -d "$DOMAIN" --email "$EMAIL" --agree-tos --non-interactive
  ln -sf /etc/nginx/sites-available/harrington.conf /etc/nginx/sites-enabled/harrington.conf
fi
nginx -t && systemctl reload nginx
# Renewals reload Nginx automatically.
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\n' >/etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh

echo "==> Service, health watchdog and daily backup"
install -m 644 "$KIT_DIR/systemd/harrington-crm.service" /etc/systemd/system/harrington-crm.service
install -m 755 "$KIT_DIR/healthcheck.sh" /usr/local/bin/harrington-healthcheck
install -m 755 "$KIT_DIR/backup-mysql.sh" /usr/local/bin/harrington-backup
cat >/etc/cron.d/harrington <<'CRON'
# Restart the app if /api/health fails twice in a row.
* * * * * root /usr/local/bin/harrington-healthcheck >/dev/null 2>&1
# Daily database backup at 02:30 server time, 14 days kept.
30 2 * * * root /usr/local/bin/harrington-backup >>/var/log/harrington-backup.log 2>&1
CRON
systemctl daemon-reload
systemctl enable harrington-crm

echo
echo "Done. Next: upload the release and run deploy.sh (see README-VPS-BN.md)."
echo "IPv6: if your DNS has an AAAA record, check:  curl -6 -sI https://${DOMAIN}/api/health"
