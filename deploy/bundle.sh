#!/usr/bin/env bash
# Builds a self-contained server bundle. Run by CI, after `pnpm install`.
#   deploy/bundle.sh <output.tar.gz>
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
out=$(realpath -m "${1:?usage: bundle.sh <output.tar.gz>}")
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

(cd "$root/server" && pnpm build)

mkdir -p "$stage/server" "$stage/client/public"
cp "$root"/server/{package.json,pnpm-lock.yaml,pnpm-workspace.yaml} "$stage/server/"
cp -r "$root/server/dist" "$stage/server/dist"
# PhysicsService reads this at boot; without it trees don't block shots.
cp "$root/client/public/POS.json" "$stage/client/public/"

(cd "$stage/server" && pnpm install --prod --frozen-lockfile)

tar -C "$stage" -czf "$out" server client
ls -lh "$out"
