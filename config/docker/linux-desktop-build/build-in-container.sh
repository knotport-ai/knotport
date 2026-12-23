#!/usr/bin/env bash
# Builds the Linux x64 packages on the Ubuntu 20.04 floor. The host needs only Docker:
#   config/docker/linux-desktop-build/build-in-container.sh [command...]
# Without a command it installs dependencies and runs `pnpm run build:linux`.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd -P)"
cache="${KNOTPORT_LINUX_BUILD_CACHE:-$repo/out/linux-build-home}"
socket=/var/run/docker.sock
image=knotport-linux-desktop-build

if [ "$(uname -m)" != x86_64 ]; then
  echo 'The Linux x64 packages need an x86_64 Docker host.' >&2
  exit 1
fi
mkdir -p "$cache"
docker build --tag "$image" "$repo/config/docker/linux-desktop-build"

if [ "$#" -eq 0 ]; then
  set -- bash -euc '
    pnpm install --frozen-lockfile
    pnpm -C mobile install --frozen-lockfile
    pnpm run build:linux
  '
fi

# Same path inside and out: the helper builds pass their bind mounts to the host daemon.
exec docker run --rm --init --shm-size=1g \
  --user "$(id -u):$(id -g)" \
  --group-add "$(stat -c '%g' "$socket")" \
  --volume "$socket:$socket" \
  --volume "$repo:$repo" \
  --volume "$cache:$cache" \
  --workdir "$repo" \
  --env HOME="$cache" \
  --env CARGO_HOME="$cache/.cargo" \
  --env CI=1 \
  --env KNOTPORT_BUILD_IDENTITY \
  --env HUSKY=0 \
  --env KNOTPORT_INSTALL_DEV_CLI=0 \
  --env NODE_OPTIONS=--max-old-space-size=12288 \
  "$image" "$@"
