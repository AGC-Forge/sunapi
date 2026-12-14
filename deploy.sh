#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/var/www/sunapi"
cd "$APP_DIR"

echo "==> Pull / build image"
docker compose build --pull

echo "==> Restart container"
docker compose up -d

echo "==> Tunggu healthcheck"
for i in $(seq 1 30); do
  if docker inspect --format='{{.State.Health.Status}}' suno-api 2>/dev/null | grep -q healthy; then
    echo "API healthy."
    break
  fi
  sleep 2
done

echo "==> Reload Nginx"
sudo nginx -t && sudo systemctl reload nginx

echo "==> Deploy selesai."
