#!/usr/bin/env bash
set -euo pipefail

DOMAIN="suno-api.agcforge.com"
EMAIL="id.tubexxi@gmail.com"

echo "==> Update & install dependensi"
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl gnupg nginx certbot python3-certbot-nginx

echo "==> Install Docker Engine + Compose plugin"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo usermod -aG docker "$USER" || true

echo "==> Arahkan DNS check"
getent hosts "$DOMAIN" || { echo "DNS $DOMAIN belum resolve, hentikan."; exit 1; }

echo "==> Pasang config Nginx awal (HTTP) untuk certbot"
sudo tee /etc/nginx/sites-available/suno-api >/dev/null <<'NGINX'
server {
    listen 80;
    server_name api.yourdomain.com;
    location /.well-known/acme-challenge/ {
        root /var/www/html;
    }
    location / {
        return 301 https://$host$request_uri;
    }
}
NGINX
sudo ln -sf /etc/nginx/sites-available/suno-api /etc/nginx/sites-enabled/suno-api
sudo nginx -t && sudo systemctl reload nginx

echo "==> Terbitkan sertifikat Let's Encrypt"
sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect || true

echo "==> Konfigurasi HTTPS lengkap (proxy streaming)"
sudo tee /etc/nginx/sites-available/suno-api >/dev/null <<NGINX
limit_req_zone \$binary_remote_addr zone=sunoapi:10m rate=30r/m;

server {
    listen 80;
    server_name $DOMAIN;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 301 https://\$host\$request_uri; }
}

server {
    listen 443 ssl http2;
    server_name $DOMAIN;

    ssl_certificate     /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    client_max_body_size 50M;

    location / {
        proxy_pass http://127.0.0.1:3334;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }

    location /api/ {
        limit_req zone=sunoapi burst=10 nodelay;
        proxy_pass http://127.0.0.1:3334;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }
}
NGINX
sudo nginx -t && sudo systemctl reload nginx

echo "==> Auto-renew certbot"
sudo systemctl enable --now certbot.timer || true

echo "==> Selesai. Lanjutkan dengan deploy.sh setelah .env terisi."
