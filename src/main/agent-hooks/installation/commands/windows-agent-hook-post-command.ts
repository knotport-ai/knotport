import type { AgentHookSource } from '../../../../shared/agent-hook-listener/transport/agent-hook-relay'

/** Extra form lines precede payload@- and must end with ` ^`. */
export function buildWindowsAgentHookPostCommand(
  source: AgentHookSource | { delayedExpansion: AgentHookSource; stdinFile?: string },
  extraFormLines: readonly string[] = []
): string {
  const delayed = typeof source === 'object'
  const delimiter = delayed ? '!' : '%'
  const sourceName = delayed ? source.delayedExpansion : source
  const stdinPrefix = delayed && source.stdinFile ? `<"${source.stdinFile}" ` : ''
  const env = (name: string): string => `${delimiter}${name}${delimiter}`
  const invoke = (authArg: string): string =>
    [
      `  ${stdinPrefix}"${env('SystemRoot')}\\System32\\curl.exe" -sS -X POST "http://127.0.0.1:${env('KNOTPORT_AGENT_HOOK_PORT')}/hook/${sourceName}" ^`,
      '    --connect-timeout 0.5 --max-time 1.5 ^',
      '    -H "Content-Type: application/x-www-form-urlencoded" ^',
      `    ${authArg} ^`,
      `    --data-urlencode "paneKey=${env('KNOTPORT_PANE_KEY')}" ^`,
      `    --data-urlencode "tabId=${env('KNOTPORT_TAB_ID')}" ^`,
      `    --data-urlencode "launchToken=${env('KNOTPORT_AGENT_LAUNCH_TOKEN')}" ^`,
      `    --data-urlencode "worktreeId=${env('KNOTPORT_WORKTREE_ID')}" ^`,
      `    --data-urlencode "env=${env('KNOTPORT_AGENT_HOOK_ENV')}" ^`,
      `    --data-urlencode "version=${env('KNOTPORT_AGENT_HOOK_VERSION')}" ^`,
      ...extraFormLines.map((line) => `  ${line}`),
      '    --data-urlencode "payload@-" >nul 2>nul'
    ].join('\r\n')
  // Avoid PowerShell startup; qualify curl to prevent repo-local payload interception.
  return [
    'set "KNOTPORT_HOOK_CURL_CFG="',
    `if defined KNOTPORT_AGENT_HOOK_CURL_CONFIG if exist "${env('KNOTPORT_AGENT_HOOK_CURL_CONFIG')}" set "KNOTPORT_HOOK_CURL_CFG=${env('KNOTPORT_AGENT_HOOK_CURL_CONFIG')}"`,
    'if defined KNOTPORT_HOOK_CURL_CFG (',
    invoke(`-K "${env('KNOTPORT_HOOK_CURL_CFG')}"`),
    ') else (',
    invoke(`-H "X-Knotport-Agent-Hook-Token: ${env('KNOTPORT_AGENT_HOOK_TOKEN')}"`),
    ')'
  ].join('\r\n')
}

// curl.exe avoids PowerShell startup and code-page corruption of UTF-8 payloads.
export function buildWindowsAgentHookCurlPostCommand(source: AgentHookSource): string {
  const invoke = (authArg: string): string =>
    [
      '  "%SystemRoot%\\System32\\curl.exe" -sS -X POST',
      `"http://127.0.0.1:%KNOTPORT_AGENT_HOOK_PORT%/hook/${source}"`,
      '--connect-timeout 0.5 --max-time 1.5',
      '-H "Content-Type: application/x-www-form-urlencoded"',
      authArg,
      '--data-urlencode "paneKey=%KNOTPORT_PANE_KEY%"',
      '--data-urlencode "tabId=%KNOTPORT_TAB_ID%"',
      '--data-urlencode "launchToken=%KNOTPORT_AGENT_LAUNCH_TOKEN%"',
      '--data-urlencode "worktreeId=%KNOTPORT_WORKTREE_ID%"',
      '--data-urlencode "env=%KNOTPORT_AGENT_HOOK_ENV%"',
      '--data-urlencode "version=%KNOTPORT_AGENT_HOOK_VERSION%"',
      '--data-urlencode "payload@-"',
      '>nul 2>&1'
    ].join(' ')
  return [
    'set "KNOTPORT_HOOK_CURL_CFG="',
    'if defined KNOTPORT_AGENT_HOOK_CURL_CONFIG if exist "%KNOTPORT_AGENT_HOOK_CURL_CONFIG%" set "KNOTPORT_HOOK_CURL_CFG=%KNOTPORT_AGENT_HOOK_CURL_CONFIG%"',
    'if defined KNOTPORT_HOOK_CURL_CFG (',
    invoke('-K "%KNOTPORT_HOOK_CURL_CFG%"'),
    ') else (',
    invoke('-H "X-Knotport-Agent-Hook-Token: %KNOTPORT_AGENT_HOOK_TOKEN%"'),
    ')'
  ].join('\r\n')
}
