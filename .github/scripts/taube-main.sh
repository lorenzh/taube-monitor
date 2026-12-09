#!/bin/sh
# Runs the monitor checks with the Taube of a checkout in place of the
# locked release. Run it from the monitor checkout.
set -eu
taube=${1:?Usage: taube-main.sh TAUBE_CHECKOUT}
pack=$(mktemp -d)
trap 'rm -rf "$pack"' EXIT
(
  cd "$taube"
  bun install --frozen-lockfile
  bun run build
  npm pack --ignore-scripts --silent --pack-destination "$pack" >/dev/null
)
bun install --frozen-lockfile
bun add --no-save "$pack"/losoft-taube-*.tgz
bun run check
bun test
