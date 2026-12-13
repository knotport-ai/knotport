import { createManagedCommandMatcher } from '../../agent-hooks/installation/commands/managed-hook-command-matching'

const LEGACY_ORCA_STATUSLINE_MARKER =
  /(?:\.orca[\\/]agent-hooks[\\/]|ORCA_(?:PANE_KEY|AGENT_PANE|AGENT_HOOK_(?:PORT|TOKEN|ROOT)))/

function normalizeLegacyOrcaTokens(text: string): string {
  return text
    .replaceAll('.orca/agent-hooks/', '.knotport/agent-hooks/')
    .replaceAll('.orca\\agent-hooks\\', '.knotport\\agent-hooks\\')
    .replaceAll('ORCA_PANE_KEY', 'KNOTPORT_PANE_KEY')
    .replaceAll('ORCA_AGENT_PANE', 'KNOTPORT_AGENT_PANE')
    .replaceAll('ORCA_AGENT_HOOK_PORT', 'KNOTPORT_AGENT_HOOK_PORT')
    .replaceAll('ORCA_AGENT_HOOK_TOKEN', 'KNOTPORT_AGENT_HOOK_TOKEN')
    .replaceAll('ORCA_AGENT_HOOK_ROOT', 'KNOTPORT_AGENT_HOOK_ROOT')
}

// Legacy Orca builds installed an identical statusLine wrapper under ~/.orca/agent-hooks with ORCA_* env vars.
export function normalizeLegacyOrcaStatusLineCommand(command: string): string | null {
  let sawLegacy = LEGACY_ORCA_STATUSLINE_MARKER.test(command)
  const normalized = normalizeLegacyOrcaTokens(command).replace(
    /(-EncodedCommand\s+)([A-Za-z0-9+/=]+)/gi,
    (full, prefix: string, encoded: string) => {
      try {
        const decoded = Buffer.from(encoded, 'base64').toString('utf16le')
        if (!LEGACY_ORCA_STATUSLINE_MARKER.test(decoded)) {
          return full
        }
        sawLegacy = true
        return `${prefix}${Buffer.from(normalizeLegacyOrcaTokens(decoded), 'utf16le').toString('base64')}`
      } catch {
        return full
      }
    }
  )
  return sawLegacy ? normalized : null
}

export function isManagedStatusLineCommand(command: string, scriptFileName: string): boolean {
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  if (isManagedCommand(command)) {
    return true
  }
  const normalizedLegacy = normalizeLegacyOrcaStatusLineCommand(command)
  return normalizedLegacy !== null && isManagedCommand(normalizedLegacy)
}
