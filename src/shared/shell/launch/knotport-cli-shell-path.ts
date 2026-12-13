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
fi`
