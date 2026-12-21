#!/usr/bin/env bash
# One-time VPS setup (Ubuntu, run as root). Safe to run again.
#   bash setup-vps.sh "<deploy public key>"
#
# Made for a server that already runs something else: it has its own Node copy,
# users, folder and Redis database, and does not touch the web server.
set -euo pipefail

key=${1:?usage: setup-vps.sh "<deploy public key>"}
port=4000
node_version=v24.14.1
base=/opt/vynix

[[ $EUID -eq 0 ]] || { echo "Run as root" >&2; exit 1; }
[[ $key == ssh-* ]] || { echo "That doesn't look like a public key" >&2; exit 1; }
if ! systemctl is-active --quiet vynix && ss -Hltn "sport = :$port" | grep -q .; then
    echo "Port $port is already used by another program; nothing was changed." >&2
    exit 1
fi

if ! ss -Hltn "sport = :6379" | grep -q .; then
    # Keep Ubuntu from restarting the other app's services after the install.
    export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
    apt-get update
    apt-get install -y --no-install-recommends redis-server
fi

# vynix runs the game; vynix-deploy only uploads releases and restarts it.
id vynix &>/dev/null || useradd --system --no-create-home --shell /usr/sbin/nologin vynix
id vynix-deploy &>/dev/null || useradd --create-home --shell /bin/bash vynix-deploy
install -d -m 700 -o vynix-deploy -g vynix-deploy /home/vynix-deploy/.ssh
printf 'restrict %s\n' "$key" > /home/vynix-deploy/.ssh/authorized_keys
chown vynix-deploy:vynix-deploy /home/vynix-deploy/.ssh/authorized_keys
chmod 600 /home/vynix-deploy/.ssh/authorized_keys
echo 'vynix-deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart vynix.service' > /etc/sudoers.d/vynix
chmod 440 /etc/sudoers.d/vynix
visudo -cf /etc/sudoers.d/vynix

install -d -m 755 "$base"
install -d -m 755 -o vynix-deploy -g vynix-deploy "$base/releases"
# The deploy user swaps the `current` link, so it must own the folder itself.
chown vynix-deploy:vynix-deploy "$base"

if [[ $(/usr/local/lib/vynix/node --version 2>/dev/null || true) != "$node_version" ]]; then
    case $(uname -m) in
        x86_64) arch=x64 ;;
        aarch64) arch=arm64 ;;
        *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;;
    esac
    file=node-$node_version-linux-$arch.tar.xz
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    cd "$tmp"
    curl -fsSLO "https://nodejs.org/dist/$node_version/$file"
    curl -fsSL "https://nodejs.org/dist/$node_version/SHASUMS256.txt" | grep " $file\$" | sha256sum -c -
    tar -xJf "$file" --strip-components=2 "${file%.tar.xz}/bin/node"
    install -D -m 755 node /usr/local/lib/vynix/node
fi

cat > /etc/systemd/system/vynix.service <<UNIT
[Unit]
Description=Zentra game server
After=network.target redis-server.service

[Service]
User=vynix
WorkingDirectory=$base/current/server
Environment=NODE_ENV=production PORT=$port REDIS_URL=redis://127.0.0.1:6379/1 ACCOUNTS_DB=/var/lib/vynix/accounts.sqlite
# Optional secrets (such as STATS_KEY) live in /etc/vynix.env, which this script never writes.
EnvironmentFile=-/etc/vynix.env
# Accounts live here, outside the releases that deploys delete.
StateDirectory=vynix
StateDirectoryMode=0700
ExecStart=/usr/local/lib/vynix/node --max-old-space-size=128 dist/server/src/main
Restart=always
RestartSec=3
# If memory runs out, restart the game rather than hurt the other app.
MemoryMax=220M
OOMScoreAdjust=500
# Only the local web server and Redis may talk to it.
IPAddressDeny=any
IPAddressAllow=localhost
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable vynix.service

echo "Ready. The service starts with the first deploy."
