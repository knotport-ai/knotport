#!/bin/sh
# Installs or upgrades the Knotport cloud gateway for the current user on a Linux x64 server.
# install-cloud-gateway.mjs uploads this beside the server package and runs it; it is safe to rerun.
#
#   KNOTPORT_CLOUD_GATEWAY_PACKAGE   path of the uploaded knotport-server-linux-x64.tar.gz
#   KNOTPORT_CLOUD_GATEWAY_GUARD     path of the uploaded knotport-guard-linux-x64, or empty
#   KNOTPORT_CLOUD_GATEWAY_PORT      local port the gateway listens on (loopback only)
#   KNOTPORT_CLOUD_GATEWAY_ADDRESS   wss:// address phones and computers reach it at, or empty
#   KNOTPORT_CLOUD_GATEWAY_FUNNEL    Tailscale Funnel port to publish it on, or empty
#   KNOTPORT_CLOUD_GATEWAY_HTTPS_HOST  public host name to serve with Caddy and its own certificate, or empty
#   KNOTPORT_CLOUD_GATEWAY_FORCE     1 to install on a server with less free memory than it needs
set -eu
PACKAGE="${KNOTPORT_CLOUD_GATEWAY_PACKAGE:?}"
PORT="${KNOTPORT_CLOUD_GATEWAY_PORT:?}"
GUARD="${KNOTPORT_CLOUD_GATEWAY_GUARD:-}"
ADDRESS="${KNOTPORT_CLOUD_GATEWAY_ADDRESS:-}"
FUNNEL="${KNOTPORT_CLOUD_GATEWAY_FUNNEL:-}"
HTTPS_HOST="${KNOTPORT_CLOUD_GATEWAY_HTTPS_HOST:-}"
ROOT="$HOME/.local/share/knotport-cloud-gateway"
SERVICE=knotport-serve.service

say() { printf '[cloud-gateway] %s\n' "$1" >&2; }

[ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || { say 'This package needs Linux on x86_64.'; exit 1; }

# The server needs about 700 MB while it starts. On a host without that much to spare it never
# becomes ready, and its retries starve everything else running there.
NEEDED_MB=1024
FREE_MB="$(awk '/^MemAvailable:|^SwapFree:/ { kb += $2 } END { print int(kb / 1024) }' /proc/meminfo)"
# An upgrade replaces a gateway whose memory is already in use, so only a first install is checked.
RUNNING="$(XDG_RUNTIME_DIR="/run/user/$(id -u)" systemctl --user is-active "$SERVICE" 2>/dev/null || true)"
if [ "$RUNNING" != active ] && [ "$FREE_MB" -lt "$NEEDED_MB" ] &&
  [ "${KNOTPORT_CLOUD_GATEWAY_FORCE:-}" != 1 ]; then
  say "This server has $FREE_MB MB of memory to spare; the gateway needs $NEEDED_MB MB."
  say 'Use a server with 2 GB of memory or more, or pass --force to install anyway.'
  rm -f "$PACKAGE"
  exit 1
fi

# A user service only outlives the SSH session when the account may linger.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
if [ "$(loginctl show-user "$(id -un)" --property=Linger --value 2>/dev/null)" != yes ]; then
  say 'Letting the service run without a login session'
  sudo -n loginctl enable-linger "$(id -un)"
  sleep 2
fi

if [ -n "$FUNNEL" ]; then
  command -v tailscale >/dev/null || { say 'Tailscale is not installed on this server.'; exit 1; }
  NAME="$(tailscale status --json | sed -n 's/^ *"DNSName": "\(.*\)\.",$/\1/p' | head -n 1)"
  [ -n "$NAME" ] || { say 'Could not read this server'"'"'s Tailscale name.'; exit 1; }
  if [ "$FUNNEL" = 443 ]; then ADDRESS="wss://$NAME"; else ADDRESS="wss://$NAME:$FUNNEL"; fi
fi
if [ -n "$HTTPS_HOST" ]; then
  ADDRESS="wss://$HTTPS_HOST"
  CADDYFILE=/etc/caddy/Caddyfile
  MARK='# Managed by the Knotport cloud gateway installer.'
  if ! command -v caddy >/dev/null; then
    say 'Installing Caddy for HTTPS'
    sudo -n env DEBIAN_FRONTEND=noninteractive apt-get update -qq
    sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq caddy >/dev/null
  elif ! sudo -n grep -qxF "$MARK" "$CADDYFILE" 2>/dev/null; then
    say "Caddy already serves other sites here. Add this to $CADDYFILE and pass --address $ADDRESS:"
    say "  $HTTPS_HOST { reverse_proxy 127.0.0.1:$PORT }"
    exit 1
  fi
  printf '%s\n%s {\n\treverse_proxy 127.0.0.1:%s\n}\n' "$MARK" "$HTTPS_HOST" "$PORT" |
    sudo -n tee "$CADDYFILE" >/dev/null
  sudo -n systemctl enable caddy >/dev/null 2>&1 || true
  sudo -n systemctl reload-or-restart caddy
fi
[ -n "$ADDRESS" ] || { say 'No public address: pass --address, --https-host or --tailscale-funnel.'; exit 1; }

RELEASE="$ROOT/releases/$(sha256sum "$PACKAGE" | cut -c1-16)"
if [ ! -x "$RELEASE/bin/knotport-ide" ]; then
  say 'Unpacking the server'
  rm -rf "$RELEASE.partial" && mkdir -p "$RELEASE.partial"
  tar -xzf "$PACKAGE" -C "$RELEASE.partial"
  # The package holds one top-level folder.
  INNER="$(find "$RELEASE.partial" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  [ -x "$INNER/bin/knotport-ide" ] || { say 'The package has no bin/knotport-ide.'; exit 1; }
  rm -rf "$RELEASE" && mv "$INNER" "$RELEASE" && rm -rf "$RELEASE.partial"
fi
ln -sfn "$RELEASE" "$ROOT/current"
rm -f "$PACKAGE"
# Keep the running release and the previous one.
ls -1dt "$ROOT"/releases/*/ 2>/dev/null | tail -n +3 | xargs -r rm -rf
BIN="$ROOT/current/bin/knotport-ide"

say "Installing the service for $ADDRESS"
"$BIN" serve service install --port "$PORT" --bind 127.0.0.1 --pairing-address "$ADDRESS" \
  --command "$BIN" >/dev/null
# The sandbox itself is Bubblewrap; without it no agent starts.
if ! command -v bwrap >/dev/null; then
  say 'Installing Bubblewrap for the agent sandbox'
  sudo -n env DEBIAN_FRONTEND=noninteractive apt-get update -qq || true
  sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq bubblewrap >/dev/null ||
    say 'Could not install bubblewrap; install it yourself before starting agents here.'
fi

# Agents run inside the workspace sandbox, whose helper lives beside the server. Agent tools the
# owner installs for themselves (~/.local/bin) must be on the service's path too.
DROP_IN="$HOME/.config/systemd/user/$SERVICE.d"
mkdir -p "$DROP_IN" "$ROOT/bin"
if [ -n "$GUARD" ] && [ -f "$GUARD" ]; then
  install -m 0755 "$GUARD" "$ROOT/bin/knotport-guard"
  rm -f "$GUARD"
fi
# 1 carries any computer that turns on internet access; empty keeps an earlier install's choice.
PUBLIC="${KNOTPORT_CLOUD_GATEWAY_PUBLIC:-}"
if [ -z "$PUBLIC" ] && grep -q '^Environment=KNOTPORT_GATEWAY_PUBLIC_LINKS=1$' "$DROP_IN/cloud-gateway.conf" 2>/dev/null; then
  PUBLIC=1
fi
{
  printf '[Service]\n'
  if [ "$PUBLIC" = 1 ]; then
    printf 'Environment=KNOTPORT_GATEWAY_PUBLIC_LINKS=1\n'
  fi
  printf 'Environment=PATH=%s/.local/bin:/usr/local/bin:/usr/bin:/bin\n' "$HOME"
  if [ -x "$ROOT/bin/knotport-guard" ]; then
    printf 'Environment=KNOTPORT_GUARD_BIN=%s/bin/knotport-guard\n' "$ROOT"
  fi
} >"$DROP_IN/cloud-gateway.conf"
systemctl --user daemon-reload
systemctl --user enable "$SERVICE" >/dev/null 2>&1 || true
systemctl --user restart "$SERVICE"

if [ -n "$FUNNEL" ]; then
  say "Publishing on Tailscale Funnel port $FUNNEL"
  sudo -n tailscale funnel --bg --https="$FUNNEL" "http://127.0.0.1:$PORT" >/dev/null
fi

say 'Waiting for the gateway to answer'
TRIES=0
until timeout 10 "$BIN" pair devices >/dev/null 2>&1; do
  TRIES=$((TRIES + 1))
  if [ "$TRIES" -gt 30 ]; then
    # Never leave a service behind that keeps failing and restarting.
    systemctl --user disable --now "$SERVICE" >/dev/null 2>&1 || true
    if [ -n "$FUNNEL" ]; then
      sudo -n tailscale funnel --https="$FUNNEL" off >/dev/null 2>&1 || true
    fi
    say 'The gateway did not start, so its service was turned off again. Recent service log:'
    journalctl --user -u "$SERVICE" -n 30 --no-pager >&2 || true
    exit 1
  fi
  sleep 2
done

# The installer reads these lines; everything else goes to stderr.
printf 'address=%s\n' "$ADDRESS"
printf 'phone=%s\n' "$("$BIN" pair --mobile --address "$ADDRESS" --json | tr -d '\n')"
printf 'link=%s\n' "$("$BIN" pair gateway --offer --address "$ADDRESS" --json | tr -d '\n')"
