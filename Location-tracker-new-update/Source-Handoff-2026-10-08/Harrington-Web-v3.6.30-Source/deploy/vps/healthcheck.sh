#!/usr/bin/env bash
# Runs every minute (cron). Restarts the app after two failed health checks
# in a row, so a hung process never leaves phones unable to check in.
STATE=/run/harrington-health-failures
if curl -fsS --max-time 10 http://127.0.0.1:3000/api/health | grep -q '"ok":true'; then
  echo 0 >"$STATE"; exit 0
fi
failures=$(( $(cat "$STATE" 2>/dev/null || echo 0) + 1 ))
echo "$failures" >"$STATE"
if (( failures >= 2 )); then
  logger -t harrington-health "health check failed ${failures}x; restarting harrington-crm"
  systemctl restart harrington-crm
  echo 0 >"$STATE"
fi
