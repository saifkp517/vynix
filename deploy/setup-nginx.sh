#!/usr/bin/env bash
# One-time nginx site for the game server (run as root on the VPS).
#   bash setup-nginx.sh game.example.com
# Adds one new site and leaves the others alone. Then add HTTPS with:
#   certbot --nginx -d game.example.com
set -euo pipefail

domain=${1:?usage: setup-nginx.sh <domain>}
[[ $domain =~ ^[A-Za-z0-9.-]+$ ]] || { echo "That doesn't look like a domain" >&2; exit 1; }
nginx=${NGINX_DIR:-/etc/nginx}
site=$nginx/sites-available/zentra
link=$nginx/sites-enabled/zentra

# certbot edits this file later, so never overwrite it.
if [[ -e $site || -e $link ]]; then
    echo "$site already exists; nothing was changed." >&2
    exit 1
fi

cat > "$site" <<SITE
map \$http_upgrade \$zentra_connection {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name $domain;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$zentra_connection;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_buffering off;
    }
}
SITE
ln -s "$site" "$link"

if ! nginx -t; then
    rm -f "$link" "$site"
    echo "nginx rejected the config, so the new site was removed." >&2
    exit 1
fi
systemctl reload nginx
echo "Ready. Next: certbot --nginx -d $domain"
