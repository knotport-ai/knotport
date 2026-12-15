#!/bin/sh
# Installs or upgrades the Knotport cloud gateway for the current user on a Linux x64 server.
# install-cloud-gateway.mjs, or the desktop app, uploads this beside the server package and runs it;
# it is safe to rerun. A run that stops prints failure=<reason>, which the app explains.
#
#   KNOTPORT_CLOUD_GATEWAY_PACKAGE   path of the uploaded knotport-server-linux-x64.tar.gz
#   KNOTPORT_CLOUD_GATEWAY_GUARD     path of the uploaded knotport-guard-linux-x64, or empty
#   KNOTPORT_CLOUD_GATEWAY_PORT      local port the gateway listens on (loopback only)
#   KNOTPORT_CLOUD_GATEWAY_ADDRESS   wss:// address phones and computers reach it at, or empty
#   KNOTPORT_CLOUD_GATEWAY_FUNNEL    Tailscale Funnel port to publish it on, or empty
#   KNOTPORT_CLOUD_GATEWAY_HTTPS_HOST  public host name to serve with Caddy and its own certificate, or empty
#   KNOTPORT_CLOUD_GATEWAY_PRIVATE_HOST  Tailscale or private IPv4 address of this server to listen on, or empty
#   KNOTPORT_CLOUD_GATEWAY_SUDO_STDIN  1 when the first line of standard input is the sudo password
#   KNOTPORT_CLOUD_GATEWAY_FORCE     1 to install on a server with less free memory than it needs
set -eu
PACKAGE="${KNOTPORT_CLOUD_GATEWAY_PACKAGE:?}"
PORT="${KNOTPORT_CLOUD_GATEWAY_PORT:?}"
GUARD="${KNOTPORT_CLOUD_GATEWAY_GUARD:-}"
ADDRESS="${KNOTPORT_CLOUD_GATEWAY_ADDRESS:-}"
FUNNEL="${KNOTPORT_CLOUD_GATEWAY_FUNNEL:-}"
HTTPS_HOST="${KNOTPORT_CLOUD_GATEWAY_HTTPS_HOST:-}"
PRIVATE_HOST="${KNOTPORT_CLOUD_GATEWAY_PRIVATE_HOST:-}"
BIND=127.0.0.1
ROOT="$HOME/.local/share/knotport-cloud-gateway"
SERVICE=knotport-serve.service

say() { printf '[cloud-gateway] %s\n' "$1" >&2; }
fail() { printf 'failure=%s\n' "$1"; say "$2"; exit 1; }
case "$PORT" in ''|*[!0-9]*) fail address 'Invalid gateway port.' ;; esac
[ "$PORT" -ge 1024 ] && [ "$PORT" -le 65535 ] || fail address 'Invalid gateway port.'
case "$HTTPS_HOST" in *[!a-zA-Z0-9.-]*|-*) fail address 'Invalid HTTPS host.' ;; esac
case "$FUNNEL" in ''|443|8443|10000) ;; *) fail address 'Invalid Funnel port.' ;; esac
if [ -n "$PRIVATE_HOST" ]; then
  case "$PRIVATE_HOST" in *[!0-9.]*) fail address 'Invalid private host.' ;; esac
  awk -v ip="$PRIVATE_HOST" 'BEGIN {
    if (split(ip, octet, "[.]") != 4) exit 1
    for (i=1; i<=4; i++) if (octet[i] !~ /^(0|[1-9][0-9]?[0-9]?)$/ || octet[i]+0 > 255) exit 1
    a=octet[1]+0; b=octet[2]+0
    exit !(a==10 || (a==172 && b>=16 && b<=31) || (a==192 && b==168) || (a==100 && b>=64 && b<=127))
  }' || fail address 'Expected a private or Tailscale address.'
fi

# Use an unexported shell variable. Only sudo reads the password, through its standard input.
unset gateway_password
gateway_password=
if [ "${KNOTPORT_CLOUD_GATEWAY_SUDO_STDIN:-}" = 1 ]; then
  IFS= read -r gateway_password || fail sudo 'Missing administrator password.'
fi
as_root() {
  if [ "$(id -u)" = 0 ]; then "$@"
  elif [ -n "$gateway_password" ]; then
    printf '%s\n' "$gateway_password" | sudo -S -p '' -- sh -c 'exec "$@" </dev/null' sh "$@"
  else sudo -n -- "$@"; fi
}
need_root() {
  as_root true </dev/null 2>/dev/null ||
    fail sudo "$1 needs administrator rights (sudo), and this account has to give its password for that."
}
install_package() {
  command -v apt-get >/dev/null ||
    fail packages "This server has no apt-get. Install $1 yourself, then try again."
  as_root env DEBIAN_FRONTEND=noninteractive apt-get update -qq >&2 || true
  as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$1" >&2
}

[ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] ||
  fail platform 'This package needs Linux on x86_64.'
command -v systemctl >/dev/null || fail platform 'This server does not use systemd.'

# The server needs about 700 MB while it starts. On a host without that much to spare it never
# becomes ready, and its retries starve everything else running there.
NEEDED_MB=1024
FREE_MB="$(awk '/^MemAvailable:|^SwapFree:/ { kb += $2 } END { print int(kb / 1024) }' /proc/meminfo)"
# An upgrade replaces a gateway whose memory is already in use, so only a first install is checked.
RUNNING="$(XDG_RUNTIME_DIR="/run/user/$(id -u)" systemctl --user is-active "$SERVICE" 2>/dev/null || true)"
if [ "$RUNNING" != active ] && [ "$FREE_MB" -lt "$NEEDED_MB" ] &&
  [ "${KNOTPORT_CLOUD_GATEWAY_FORCE:-}" != 1 ]; then
  rm -f "$PACKAGE"
  say 'Use a server with 2 GB of memory or more, or pass --force to install anyway.'
  fail memory "This server has $FREE_MB MB of memory to spare; the gateway needs $NEEDED_MB MB."
fi

FREE_DISK_MB="$(df -Pk "$HOME" | awk 'NR == 2 { print int($4 / 1024) }')"
if [ "$RUNNING" != active ] && [ "$FREE_DISK_MB" -lt 500 ]; then
  rm -f "$PACKAGE"
  fail disk "This server has $FREE_DISK_MB MB of disk space to spare; the gateway needs 500 MB."
fi

# Never take over a Knotport service, or a port, that something else here already uses.
UNIT="$HOME/.config/systemd/user/$SERVICE"
if [ -f "$UNIT" ] && ! grep -qF "$ROOT" "$UNIT"; then
  fail busy 'This server already runs a Knotport service of its own for this account.'
fi
# A gateway that is already here keeps its port; a new one takes the next free port.
if [ -f "$UNIT" ]; then
  KEPT="$(grep -oE -- '--port"? "?[0-9]+' "$UNIT" | grep -oE '[0-9]+$' | head -n 1)" || true
  PORT="${KEPT:-$PORT}"
elif command -v ss >/dev/null; then
  LAST=$((PORT + 20))
  while [ -n "$(ss -Hltn "sport = :$PORT" 2>/dev/null)" ]; do
    PORT=$((PORT + 1))
    [ "$PORT" -lt "$LAST" ] || fail busy 'No free port was found on this server.'
  done
fi

[ "$PORT" -ge 1024 ] && [ "$PORT" -le 65535 ] || fail busy 'No available gateway port.'

# A user service only outlives the SSH session when the account may linger.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
if [ "$(loginctl show-user "$(id -un)" --property=Linger --value 2>/dev/null)" != yes ]; then
  say 'Letting the service run without a login session'
  # Many systems let an account do this for itself.
  if ! loginctl --no-ask-password enable-linger "$(id -un)" </dev/null >/dev/null 2>&1; then
    need_root 'Keeping the gateway running after you sign out'
    as_root loginctl enable-linger "$(id -un)"
  fi
  sleep 2
fi

if [ -n "$FUNNEL" ]; then
  command -v tailscale >/dev/null || { say 'Tailscale is not installed on this server.'; exit 1; }
  NAME="$(tailscale status --json | sed -n 's/^ *"DNSName": "\(.*\)\.",$/\1/p' | head -n 1)"
  [ -n "$NAME" ] || { say 'Could not read this server'"'"'s Tailscale name.'; exit 1; }
  if [ "$FUNNEL" = 443 ]; then ADDRESS="wss://$NAME"; else ADDRESS="wss://$NAME:$FUNNEL"; fi
fi
if [ -n "$PRIVATE_HOST" ]; then
  if command -v ip >/dev/null && ! ip -o addr show | grep -qF " $PRIVATE_HOST/"; then
    fail address "$PRIVATE_HOST is not an address of this server."
  fi
  ADDRESS="ws://$PRIVATE_HOST:$PORT"
  BIND="$PRIVATE_HOST"
fi
# Agents start only inside this sandbox, so say so now and not after the first task fails.
command -v bwrap >/dev/null || need_root 'Installing Bubblewrap, the sandbox agents run in,'
if [ -n "$HTTPS_HOST" ]; then
  need_root 'Setting up HTTPS'
  ADDRESS="wss://$HTTPS_HOST"
  CADDYFILE=/etc/caddy/Caddyfile
  MARK='# Managed by the Knotport cloud gateway installer.'
  if ! command -v caddy >/dev/null; then
    say 'Installing Caddy for HTTPS'
    if [ -n "$(ss -Hltn '( sport = :80 or sport = :443 )' 2>/dev/null)" ]; then
      fail web-server 'Another web server already uses port 80 or 443 here.'
    fi
    install_package caddy || fail packages 'Could not install Caddy on this server.'
  elif ! as_root grep -qxF "$MARK" "$CADDYFILE" 2>/dev/null; then
    say "Add this to $CADDYFILE and pass --address $ADDRESS: $HTTPS_HOST { reverse_proxy 127.0.0.1:$PORT }"
    fail web-server 'Caddy already serves other sites here.'
  fi
  caddy_config="$(mktemp)"
  trap 'rm -f "$caddy_config"' EXIT
  printf '%s\n%s {\n\treverse_proxy 127.0.0.1:%s\n}\n' "$MARK" "$HTTPS_HOST" "$PORT" >"$caddy_config"
  as_root install -m 0644 "$caddy_config" "$CADDYFILE"
  rm -f "$caddy_config"
  trap - EXIT
  as_root systemctl enable caddy >/dev/null 2>&1 || true
  as_root systemctl reload-or-restart caddy
fi
[ -n "$ADDRESS" ] || { say 'No address: pass --address, --https-host, --private-host or --tailscale-funnel.'; exit 1; }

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
"$BIN" serve service install --port "$PORT" --bind "$BIND" --pairing-address "$ADDRESS" \
  --command "$BIN" >/dev/null
# The sandbox itself is Bubblewrap; without it no agent starts.
if ! command -v bwrap >/dev/null; then
  say 'Installing Bubblewrap for the agent sandbox'
  # In a subshell: the gateway works without it, so a failure here is a note and not the end.
  (install_package bubblewrap) >/dev/null ||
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
  if [ -n "$PRIVATE_HOST" ]; then
    # After a restart the address, Tailscale's above all, appears later than this service starts.
    printf 'TimeoutStartSec=infinity\n'
    printf "ExecStartPre=/bin/sh -c 'until ip -o addr show | grep -qF \" %s/\"; do sleep 2; done'\n" "$PRIVATE_HOST"
  fi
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
  as_root tailscale funnel --bg --https="$FUNNEL" "http://127.0.0.1:$PORT" >/dev/null
fi

gateway_password=
say 'Waiting for the gateway to answer'
TRIES=0
until timeout 10 "$BIN" pair devices >/dev/null 2>&1; do
  TRIES=$((TRIES + 1))
  if [ "$TRIES" -gt 30 ]; then
    # Never leave a service behind that keeps failing and restarting.
    systemctl --user disable --now "$SERVICE" >/dev/null 2>&1 || true
    if [ -n "$FUNNEL" ]; then
      as_root tailscale funnel --https="$FUNNEL" off >/dev/null 2>&1 || true
    fi
    fail start 'The gateway did not start, so its service was turned off again.'
  fi
  sleep 2
done

# The installer reads these lines; everything else goes to stderr.
printf 'address=%s\n' "$ADDRESS"
printf 'phone=%s\n' "$("$BIN" pair --mobile --address "$ADDRESS" --json | tr -d '\n')"
printf 'link=%s\n' "$("$BIN" pair gateway --offer --address "$ADDRESS" --json | tr -d '\n')"
