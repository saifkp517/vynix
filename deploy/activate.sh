#!/usr/bin/env bash
# Runs on the VPS, piped over SSH by CI: unpacks the uploaded bundle, switches
# to it, and goes back to the previous release if it doesn't come up.
set -euo pipefail

release=${1:?usage: activate.sh <release>}
base=${VYNIX_BASE:-/opt/vynix}
health=${VYNIX_HEALTH_URL:-http://127.0.0.1:4000/}
new=$base/releases/$release
previous=$(readlink "$base/current" || true)

mkdir "$new"
tar -xzf "$base/incoming.tar.gz" -C "$new"
rm -f "$base/incoming.tar.gz"

start() {
    ln -sfn "$1" "$base/current"
    sudo /usr/bin/systemctl restart vynix.service || return 1
    for _ in $(seq 30); do
        sleep 1
        curl -fsS -o /dev/null --max-time 2 "$health" 2>/dev/null && return 0
    done
    return 1
}

if ! start "$new"; then
    echo "Release $release did not become healthy. On the VPS: journalctl -u vynix" >&2
    if [[ -n $previous ]]; then
        echo "Rolling back to $previous" >&2
        start "$previous" || echo "Rollback is not healthy either" >&2
        rm -rf "$new"
    fi
    exit 1
fi

# Keep only this release and the one before it: the disk is 10 GB.
for dir in "$base"/releases/*; do
    [[ $dir == "$new" || $dir == "$previous" ]] || rm -rf "$dir"
done
echo "Live: $release"
