#!/bin/sh
# Builds the Linux x64 knotportd server package for a cloud gateway. Runs inside a linux/amd64
# container started by install-cloud-gateway.mjs: /src is this repository (read-only), /work a
# volume that keeps dependencies between runs, /out receives knotport-server-linux-x64.tar.gz.
set -eu
export DEBIAN_FRONTEND=noninteractive HUSKY=0 CI=1
NODE_VERSION="${KNOTPORT_CLOUD_GATEWAY_NODE_VERSION:?}"
PNPM_VERSION="${KNOTPORT_CLOUD_GATEWAY_PNPM_VERSION:?}"
SOURCE_COMMIT="${KNOTPORT_CLOUD_GATEWAY_SOURCE_COMMIT:?}"

step() { printf '\n[cloud-gateway] %s\n' "$1"; }

step 'Preparing the build container'
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  ca-certificates curl git rsync python3 build-essential xz-utils pkg-config >/dev/null
curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" |
  tar -xJ -C /usr/local --strip-components=1
npm install --global --silent "pnpm@${PNPM_VERSION}"
export CARGO_HOME=/work/.cargo RUSTUP_HOME=/work/.rustup PATH="/work/.cargo/bin:$PATH"
if [ ! -x /work/.cargo/bin/cargo ]; then
  curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal >/dev/null
fi

copy_source() {
  mkdir -p /work/repo
  rsync -a --delete \
    --exclude node_modules --exclude /out --exclude .git --exclude '*.app' /src/ /work/repo/
}

step 'Copying the source'
copy_source
cd /work/repo
# The build pins itself to the source commit; the copy carries no history, only that commit's id.
git init -q
printf '%s\n' "$SOURCE_COMMIT" >.git/HEAD

step 'Installing dependencies'
pnpm install --frozen-lockfile
pnpm -C mobile install --frozen-lockfile

step 'Building the phone web page'
pnpm build:mobile-web

step 'Building native modules'
pnpm build:knotportd-prebuilds
step 'Building the server'
pnpm build:knotportd-template -- --targets linux-x64-glibc
step 'Packing'
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
  config/scripts/knotportd-distribution/server-artifact/pack-knotportd-server-artifact.mjs \
  --template out/knotportd-template --target linux-x64-glibc --out-dir /out

# Agents on Linux only start inside the workspace sandbox, and the server package does not carry its
# helper. It is built here and installed beside the server.
step 'Building the agent sandbox helper'
cargo build --release --locked --manifest-path crates/knotport-guard/Cargo.toml
cp crates/knotport-guard/target/release/knotport-guard /out/knotport-guard-linux-x64
ls -la /out
