import { WINDOWS_POWERSHELL_HOOK_ENVIRONMENT_GUARD } from '../scripts/hook-stdin-contract'

export const POWERSHELL_ENCODED_COMMAND =
  /^(?:if\s+defined\s+KNOTPORT_PANE_KEY\s+)?(?:"(?:[^"\r\n]*[\\/])?(?:powershell|pwsh)(?:\.exe)?"|'(?:[^'\r\n]*[\\/])?(?:powershell|pwsh)(?:\.exe)?'|[A-Za-z]:[\\/][^;&|<>\r\n"']*[\\/]System32[\\/]WindowsPowerShell[\\/]v1\.0[\\/]powershell\.exe|(?:[^\s;&|<>\r\n"']*[\\/])?(?:powershell|pwsh)(?:\.exe)?)(?:\s+-[A-Za-z]+(?:\s+[A-Za-z]+)?)*\s+-EncodedCommand\s+([A-Za-z0-9+/=]+)$/i

export const POWERSHELL_PROGRESS_PREFIX = /^\$ProgressPreference\s*=\s*'SilentlyContinue';\s*/i

export const POWERSHELL_POLICY_PREFIX =
  /^(?:try\s*\{\s*Set-ExecutionPolicy\s+-Scope\s+Process\s+-ExecutionPolicy\s+Bypass\s+-Force\s+-ErrorAction\s+SilentlyContinue\s*\}\s*catch\s*\{\s*\};\s*|\$env:PSExecutionPolicyPreference\s*=\s*'Bypass';\s*)/i

export const POWERSHELL_UTF8_PREFIX =
  /^\[Console\]::InputEncoding\s*=\s*New-Object\s+System\.Text\.UTF8Encoding;\s*\$OutputEncoding\s*=\s*\[Console\]::InputEncoding;\s*/i

export const POWERSHELL_ENV_ASSIGNMENT = /^\$env:[A-Za-z_][A-Za-z0-9_]*\s*=\s*'(?:[^']|'')*';\s*/i

export const POWERSHELL_TEST_PATH_BRANCH =
  /^if\s*\(\s*Test-Path\s+-LiteralPath\s+'((?:[^']|'')+)'\s+-PathType\s+Leaf\s*\)\s*\{\s*&\s*'((?:[^']|'')+)';\s*exit\s+\$LASTEXITCODE\s*\}(.*)$/i

export const POWERSHELL_HOME_BRANCH =
  /^(?:\$homePath\s*=\s*\$env:HOME\s+-replace\s+'\^\/\(\[A-Za-z\]\)\/',\s*'\$1:\/';\s*\$scriptPath\s*=\s*Join-Path\s+\$homePath|\$scriptPath\s*=\s*Join-Path\s+\$env:USERPROFILE)\s+'\.knotport\\agent-hooks\\([^'\\]+)';\s*if\s*\(\s*Test-Path\s+-LiteralPath\s+\$scriptPath\s+-PathType\s+Leaf\s*\)\s*\{\s*&\s*\$scriptPath;\s*exit\s+\$LASTEXITCODE\s*\}(.*)$/i

export function isManagedScriptPathValue(
  pathValue: string,
  scriptNames: ReadonlySet<string>
): boolean {
  const normalized = pathValue.replaceAll('\\', '/')
  const match = normalized.match(/(?:^|\/)agent-hooks\/([^/]+)$/)
  return match !== null && scriptNames.has(match[1])
}

export function isKnotportPowerShellTail(tail: string): boolean {
  let rest = tail.trim()
  if (rest.startsWith(';')) {
    rest = rest.slice(1).trimStart()
  }
  if (!rest) {
    return true
  }
  rest = rest.replace(/^Write-Output\s+'(?:[^']|'')*';\s*/i, '')
  if (rest.startsWith(WINDOWS_POWERSHELL_HOOK_ENVIRONMENT_GUARD)) {
    rest = rest.slice(WINDOWS_POWERSHELL_HOOK_ENVIRONMENT_GUARD.length).trimStart()
    if (rest.startsWith(';')) {
      rest = rest.slice(1).trimStart()
    }
  }
  rest = rest.replace(/^\[Console\]::In\.ReadToEnd\(\)\s*\|\s*Out-Null(?:;\s*)?/i, '')
  rest = rest.replace(/^Write-Output\s+'\{\}';\s*/i, '')
  rest = rest.replace(/^exit\s+0$/i, '')
  return rest.trim().length === 0
}

export function isManagedPowerShellEncodedCommand(
  command: string,
  scriptNames: ReadonlySet<string>
): boolean {
  const match = command.trim().match(POWERSHELL_ENCODED_COMMAND)
  if (!match) {
    return false
  }
  let decoded: string
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf16le').trim()
  } catch {
    return false
  }
  let rest = decoded
    .replace(POWERSHELL_PROGRESS_PREFIX, '')
    .replace(POWERSHELL_POLICY_PREFIX, '')
    .replace(POWERSHELL_UTF8_PREFIX, '')
  while (POWERSHELL_ENV_ASSIGNMENT.test(rest)) {
    rest = rest.replace(POWERSHELL_ENV_ASSIGNMENT, '')
  }
  return isManagedPowerShellScript(rest, scriptNames)
}

export function isManagedPowerShellScript(
  script: string,
  scriptNames: ReadonlySet<string>
): boolean {
  const trimmed = script.trim()
  const literalMatch = trimmed.match(POWERSHELL_TEST_PATH_BRANCH)
  if (literalMatch) {
    const firstPath = literalMatch[1].replaceAll("''", "'")
    const secondPath = literalMatch[2].replaceAll("''", "'")
    return (
      isManagedScriptPathValue(firstPath, scriptNames) &&
      isManagedScriptPathValue(secondPath, scriptNames) &&
      isKnotportPowerShellTail(literalMatch[3])
    )
  }

  const homeMatch = trimmed.match(POWERSHELL_HOME_BRANCH)
  return (
    homeMatch !== null && scriptNames.has(homeMatch[1]) && isKnotportPowerShellTail(homeMatch[2])
  )
}
