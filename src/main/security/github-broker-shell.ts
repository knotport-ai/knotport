import {
  GITHUB_BROKER_BOT_TURN_UNAVAILABLE,
  GITHUB_BROKER_GIT_PROXY_ENV,
  GITHUB_BROKER_REPOSITORY_ENV,
  GITHUB_BROKER_STATUS_ENV,
  GITHUB_BROKER_TOKEN_ENV,
  GITHUB_GIT_TRANSPORT_HOST
} from '../../shared/security/github-broker-contract'

export function githubBrokerNativeShell(tool: string): string {
  if (tool !== 'gh') {
    return ''
  }
  return `local_help=0
if [ -n "\${${GITHUB_BROKER_STATUS_ENV}:-}" ]; then
  case "$#:\${1:-}:\${2:-}:\${3:-}" in
    1:--version::|1:--help::|1:-h::|1:help::|2:[a-z]*:--help:|2:[a-z]*:-h:|3:[a-z]*:[a-z]*:--help|3:[a-z]*:[a-z]*:-h)
      local_help=1;;
  esac
fi
if [ "$local_help" -eq 0 ] && [ -z "\${${GITHUB_BROKER_TOKEN_ENV}:-}" ]; then
  case "\${${GITHUB_BROKER_STATUS_ENV}:-}" in
    bot-unscoped)
      printf '%s\\n' '${GITHUB_BROKER_BOT_TURN_UNAVAILABLE}' >&2
      exit 1;;
    unscoped)
      printf '%s\\n' 'GitHub is unavailable in this workspace. Open the repository in Knotport, or use --repo OWNER/REPO in Home Chat.' >&2
      exit 1;;
    offline|ready)
      printf '%s\\n' 'The Knotport GitHub broker is disconnected. Start a new chat or worker and retry.' >&2
      exit 1;;
  esac
fi
if [ "$local_help" -eq 0 ] && [ -n "\${${GITHUB_BROKER_TOKEN_ENV}:-}" ] && [ -n "\${KNOTPORT_GUARD_POLICY_JSON:-}" ] && [ -x "\${KNOTPORT_GUARD_BIN:-}" ]; then
  native_gh=0
  has_workflow_ref=0
  case "\${1:-}:\${2:-}" in
    api:?*|auth:status|repo:clone|repo:view|pr:view|pr:list|pr:checks|pr:diff|pr:comment|pr:review|pr:merge|issue:view|issue:list|issue:create|issue:comment|run:list|run:view|workflow:list|workflow:view|workflow:run) native_gh=1;;
  esac
  for arg in "$@"; do
    case "$arg" in
      -q|--jq|--jq=*|--input|--input=*) native_gh=0;;
      -r|--ref|--ref=*) has_workflow_ref=1;;
    esac
    case "\${1:-}:$arg" in api:--json|api:--json=*|api:-F|api:-F=*|api:--field|api:--field=*) native_gh=0;; esac
  done
  if [ "\${1:-}:\${2:-}" = workflow:run ] && [ "$has_workflow_ref" -eq 0 ]; then
    native_gh=0
  fi
  if [ "$native_gh" -eq 1 ]; then
    exec "$KNOTPORT_GUARD_BIN" github-cli -- "$@"
  fi
fi
if [ -n "\${${GITHUB_BROKER_TOKEN_ENV}:-}" ] && [ "\${1:-}:\${2:-}" = pr:merge ]; then
  exec "\${KNOTPORT_CLI_COMMAND:-knotport}" __github-broker "$@"
fi
`
}

export function githubBrokerShell(tool: string): string {
  if (tool === 'gh') {
    return `  if [ "$local_help" -eq 1 ]; then
    unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN
    GH_CONFIG_DIR="$SHIM_DIR/.gh-help" GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1 GH_NO_EXTENSION_UPDATE_NOTIFIER=1 exec "$REAL_BIN" "$@"
  fi
  if [ -n "\${${GITHUB_BROKER_TOKEN_ENV}:-}" ]; then
    exec "\${KNOTPORT_CLI_COMMAND:-knotport}" __github-broker "$@"
  fi
`
  }
  if (tool === 'git') {
    return `  if [ -n "\${${GITHUB_BROKER_TOKEN_ENV}:-}" ] && [ -n "\${${GITHUB_BROKER_REPOSITORY_ENV}:-}" ] && [ -n "\${KNOTPORT_AGENT_RPC_ENDPOINT:-}" ]; then
    repo="$${GITHUB_BROKER_REPOSITORY_ENV}"
    base='http://${GITHUB_GIT_TRANSPORT_HOST}'
    dest="$base/$repo"
    proxy="socks5h://localhost$KNOTPORT_AGENT_RPC_ENDPOINT"
    if [ -n "\${${GITHUB_BROKER_GIT_PROXY_ENV}:-}" ]; then
      proxy="http://127.0.0.1:$${GITHUB_BROKER_GIT_PROXY_ENV}"
    fi
    exec "$REAL_BIN" \\
      -c "url.$dest.insteadOf=https://github.com/$repo" \\
      -c "url.$dest.insteadOf=git@github.com:$repo" \\
      -c "url.$dest.insteadOf=ssh://git@github.com/$repo" \\
      -c "http.$base.proxy=$proxy" \\
      -c "http.$base.extraHeader=" \\
      -c "http.$base.extraHeader=Authorization: Bearer $${GITHUB_BROKER_TOKEN_ENV}" \\
      -c "http.$base.followRedirects=false" \\
      -c "credential.https://github.com.helper=" \\
      -c "credential.$base.helper=" "$@"
  fi
`
  }
  return ''
}
