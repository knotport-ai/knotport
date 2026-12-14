import { GITHUB_BROKER_STATUS_ENV } from '../../security/github-broker-contract'

// Restore the guarded CLI after shell startup has rebuilt PATH.
export const KNOTPORT_GUARDED_PATH_RESTORE = `if [ -n "\${${GITHUB_BROKER_STATUS_ENV}:-}" ] && [ -n "\${KNOTPORT_RUNTIME_SHIM_DIR:-}" ]; then
  case "\${PATH:-}" in
    "$KNOTPORT_RUNTIME_SHIM_DIR"|"$KNOTPORT_RUNTIME_SHIM_DIR":*) ;;
    *) export PATH="$KNOTPORT_RUNTIME_SHIM_DIR\${PATH:+:$PATH}" ;;
  esac
fi`

// Login profiles can rebuild PATH; re-add Knotport's CLI first and Knotport's own agent copies last.
export const KNOTPORT_CLI_POSIX_PATH_RESTORE = `if [ -n "\${KNOTPORT_CLI_BIN_DIR:-}" ]; then
  case "\${PATH:-}" in
    "$KNOTPORT_CLI_BIN_DIR"|"$KNOTPORT_CLI_BIN_DIR":*) ;;
    *) export PATH="$KNOTPORT_CLI_BIN_DIR\${PATH:+:$PATH}" ;;
  esac
fi
if [ -n "\${KNOTPORT_MANAGED_AGENT_PATH:-}" ]; then
  case ":\${PATH:-}:" in
    *":$KNOTPORT_MANAGED_AGENT_PATH:"*) ;;
    *) export PATH="\${PATH:+$PATH:}$KNOTPORT_MANAGED_AGENT_PATH" ;;
  esac
fi
${KNOTPORT_GUARDED_PATH_RESTORE}`
