import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { KNOTPORT_AGENT_HOOKS_DISABLED_ENV } from '../../shared/agent-hook-listener/transport/agent-hook-suppression-env'
import { buildPosixScrubSafeEnvRestoreLines } from '../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { buildWindowsAgentHookPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

export type CommandCodeManagedScriptTarget = 'local' | 'posix'

export function buildCommandCodeManagedScript(
  target: CommandCodeManagedScriptTarget = 'local'
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      `if "%${KNOTPORT_AGENT_HOOKS_DISABLED_ENV}%"=="1" exit /b 0`,
      // The pane may still carry a port and token from before Knotport restarted.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      'if "%KNOTPORT_AGENT_HOOK_TOKEN%"=="" if not "%KNOTPORT_AGENT_HOOK_PORT%"=="" call :sourceEndpointByPort',
      ...buildWindowsHookEnvironmentGuardLines(),
      buildWindowsAgentHookPostCommand('command-code'),
      'exit /b 0',
      ':sourceEndpointByPort',
      'if not defined APPDATA exit /b 0',
      // CALL reparses arguments, so pass paths through variables and read the port without a child cmd.
      'set "KNOTPORT_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\knotport-dev\\agent-hooks"',
      'call :scanEndpointDir',
      // Per-worktree profiles live one level down; FOR /R needs a literal root.
      'if not defined KNOTPORT_AGENT_HOOK_TOKEN if exist "%APPDATA%\\knotport-dev-wt" for /d %%D in ("%APPDATA%\\knotport-dev-wt\\*") do (',
      '  set "KNOTPORT_COMMAND_CODE_ENDPOINT_DIR=%%~fD\\agent-hooks"',
      '  call :scanEndpointDir',
      ')',
      'set "KNOTPORT_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\knotport\\agent-hooks"',
      'call :scanEndpointDir',
      'exit /b 0',
      ':scanEndpointDir',
      'if defined KNOTPORT_AGENT_HOOK_TOKEN exit /b 0',
      'if exist "%KNOTPORT_COMMAND_CODE_ENDPOINT_DIR%" for /r "%KNOTPORT_COMMAND_CODE_ENDPOINT_DIR%" %%F in (endpoint.cmd) do if exist "%%~fF" (',
      '  set "KNOTPORT_COMMAND_CODE_ENDPOINT_FILE=%%~fF"',
      // A candidate can be locked or disappear between enumeration and FOR /F.
      '  call :maybeSourceEndpoint 2>nul',
      ')',
      'exit /b 0',
      ':maybeSourceEndpoint',
      'if defined KNOTPORT_AGENT_HOOK_TOKEN exit /b 0',
      'for /f "usebackq tokens=1,* delims==" %%K in ("%KNOTPORT_COMMAND_CODE_ENDPOINT_FILE%") do if "%%K"=="set KNOTPORT_AGENT_HOOK_PORT" if "%%L"=="%KNOTPORT_AGENT_HOOK_PORT%" call "%%KNOTPORT_COMMAND_CODE_ENDPOINT_FILE%%" 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Command Code strips TOKEN-named variables from hook env; pane identity survives.
    ...buildPosixScrubSafeEnvRestoreLines(),
    ...buildPosixHookPayloadCapture(),
    `if [ "\${${KNOTPORT_AGENT_HOOKS_DISABLED_ENV}:-}" = 1 ]; then exit 0; fi`,
    ...buildPosixHookSpoolLines('command-code'),
    '__knotport_read_ancestor_var() {',
    '  __knotport_name="$1"',
    '  __knotport_pid="${PPID:-}"',
    '  while [ -n "$__knotport_pid" ] && [ "$__knotport_pid" != "0" ] && [ "$__knotport_pid" != "1" ]; do',
    '    __knotport_env=""',
    '    if [ -r "/proc/$__knotport_pid/environ" ]; then',
    '      __knotport_env=$(tr "\\000" "\\n" < "/proc/$__knotport_pid/environ" 2>/dev/null)',
    '    fi',
    '    if [ -z "$__knotport_env" ]; then',
    '      __knotport_env=$(ps eww -p "$__knotport_pid" -o command= 2>/dev/null | tr " " "\\n")',
    '    fi',
    // A scrubbed hook may recover identity, but must never cross a background launch.
    `    if printf '%s\\n' "$__knotport_env" | grep -qx '${KNOTPORT_AGENT_HOOKS_DISABLED_ENV}=1'; then return 1; fi`,
    '    __knotport_value=$(printf "%s\\n" "$__knotport_env" | sed -n "s/^${__knotport_name}=//p" | head -n 1)',
    '    if [ -n "$__knotport_value" ]; then',
    '      printf "%s\\n" "$__knotport_value"',
    '      return 0',
    '    fi',
    '    __knotport_pid=$(ps -o ppid= -p "$__knotport_pid" 2>/dev/null | tr -d " ")',
    '  done',
    '  return 1',
    '}',
    '__knotport_fill_token_from_ancestor() {',
    '  __knotport_value=$(__knotport_read_ancestor_var KNOTPORT_AGENT_HOOK_TOKEN) || return 0',
    '  [ -n "$__knotport_value" ] && export "KNOTPORT_AGENT_HOOK_TOKEN=$__knotport_value"',
    '}',
    '__knotport_endpoint_value() {',
    '  __knotport_endpoint_name="$1"',
    '  __knotport_endpoint_path="$2"',
    '  sed -n "s/^${__knotport_endpoint_name}=//p" "$__knotport_endpoint_path" 2>/dev/null | head -n 1',
    '}',
    '__knotport_fill_from_endpoint_file() {',
    '  __knotport_endpoint_path="$1"',
    '  [ -r "$__knotport_endpoint_path" ] || return 0',
    '  __knotport_endpoint_port=$(__knotport_endpoint_value KNOTPORT_AGENT_HOOK_PORT "$__knotport_endpoint_path")',
    '  if [ -n "${KNOTPORT_AGENT_HOOK_PORT:-}" ] && [ -n "$__knotport_endpoint_port" ] && [ "$__knotport_endpoint_port" != "$KNOTPORT_AGENT_HOOK_PORT" ]; then',
    '    if [ "$__knotport_endpoint_path" = "${KNOTPORT_AGENT_HOOK_ENDPOINT:-}" ]; then KNOTPORT_AGENT_HOOK_ENDPOINT=; fi',
    '    return 0',
    '  fi',
    '  for __knotport_endpoint_name in KNOTPORT_AGENT_HOOK_PORT KNOTPORT_AGENT_HOOK_TOKEN KNOTPORT_AGENT_HOOK_ENV KNOTPORT_AGENT_HOOK_VERSION; do',
    '    eval "__knotport_current=\\${$__knotport_endpoint_name:-}"',
    '    [ -z "$__knotport_current" ] || continue',
    '    __knotport_endpoint_value=$(__knotport_endpoint_value "$__knotport_endpoint_name" "$__knotport_endpoint_path")',
    '    [ -n "$__knotport_endpoint_value" ] && export "$__knotport_endpoint_name=$__knotport_endpoint_value"',
    '  done',
    '}',
    'if [ -n "$KNOTPORT_AGENT_HOOK_ENDPOINT" ] && [ -r "$KNOTPORT_AGENT_HOOK_ENDPOINT" ]; then',
    '  __knotport_fill_from_endpoint_file "$KNOTPORT_AGENT_HOOK_ENDPOINT"',
    'fi',
    '# Recover stripped token metadata by matching the preserved loopback port.',
    'if [ -z "$KNOTPORT_AGENT_HOOK_TOKEN" ] && [ -n "$KNOTPORT_AGENT_HOOK_PORT" ]; then',
    '  for endpoint in \\',
    '    "$HOME/Library/Application Support/knotport-dev/agent-hooks"/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/knotport-dev/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/knotport-dev/agent-hooks"/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/knotport-dev/agent-hooks/endpoint.env" \\',
    '    "$HOME/Library/Application Support/knotport-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/knotport-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/knotport/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/knotport/agent-hooks/endpoint.env"; do',
    '    [ -r "$endpoint" ] || continue',
    '    endpoint_port=$(sed -n "s/^KNOTPORT_AGENT_HOOK_PORT=//p" "$endpoint" | head -n 1)',
    '    if [ "$endpoint_port" = "$KNOTPORT_AGENT_HOOK_PORT" ]; then',
    '      __knotport_fill_from_endpoint_file "$endpoint"',
    '      KNOTPORT_AGENT_HOOK_ENDPOINT="$endpoint"',
    '      break',
    '    fi',
    '  done',
    'fi',
    // Last resort for hosts without an endpoint file: read only the token from the parent TUI.
    'if [ -z "$KNOTPORT_AGENT_HOOK_TOKEN" ] && [ -n "$KNOTPORT_PANE_KEY" ] && [ -n "$KNOTPORT_AGENT_HOOK_PORT" ]; then',
    '  KNOTPORT_AGENT_HOOK_ENDPOINT=',
    '  __knotport_fill_token_from_ancestor',
    'fi',
    'if [ -z "$KNOTPORT_AGENT_HOOK_PORT" ] || [ -z "$KNOTPORT_AGENT_HOOK_TOKEN" ] || [ -z "$KNOTPORT_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Bound stalled posts and keep payloads and tokens off curl argv.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/command-code',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${KNOTPORT_PANE_KEY}',
        'tabId=${KNOTPORT_TAB_ID}',
        'worktreeId=${KNOTPORT_WORKTREE_ID}',
        'env=${KNOTPORT_AGENT_HOOK_ENV}',
        'version=${KNOTPORT_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}
