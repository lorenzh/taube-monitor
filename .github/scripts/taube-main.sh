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
tarball=$(echo "$pack"/losoft-taube-*.tgz)
bun add --no-save "@losoft/taube@$tarball" "@losoft/taube-next@$tarball"
bun run check
bun test
