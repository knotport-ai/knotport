import type { Translate } from '@/i18n/use-translate'
import { appleConsentDetails } from '@/components/native-chat/apple-connector-presentation'
import { APPLE_GRANT_MODES, isAppleSource } from '../../../../../shared/bots/apple-events'
import type { BotConnectorPermissionMode } from '../../../../../shared/context-adapters/types'
import { hubToolGroupName, isHubToolGroup } from '../../../../../shared/mcp-hub/hub-tool-groups'
import { connectorDisplayName } from './context-connector-rows'

/** What a grant is for, by the name the rest of the page uses. */
export function connectionServiceName(connectorId: string, t: Translate): string {
  if (isAppleSource(connectorId)) {
    return appleConsentDetails(connectorId, t).service
  }
  return isHubToolGroup(connectorId)
    ? hubToolGroupName(connectorId)
    : connectorDisplayName(connectorId)
}

/** The short names of what one Google account serves, over its three columns. */
export function googleServiceName(connectorId: string, t: Translate): string {
  switch (connectorId) {
    case 'gmail':
      return t('settings.connections.google.mail', 'Mail')
    case 'google_calendar':
      return t('settings.connections.google.calendar', 'Calendar')
    case 'google_drive':
      return t('settings.connections.google.drive', 'Drive')
    default:
      return connectorId
  }
}

export function permissionModeName(mode: BotConnectorPermissionMode, t: Translate): string {
  const names = {
    off: () => t('bots.contextAccess.mode.off', 'Off'),
    read: () => t('bots.contextAccess.mode.read', 'Read'),
    ask_on_write: () => t('bots.contextAccess.mode.askOnWrite', 'Ask on write'),
    auto_write: () => t('bots.contextAccess.mode.autoWrite', 'Auto write')
  }
  return names[mode]()
}

type Refused = Partial<Record<BotConnectorPermissionMode, string>>

/** Apple data has one way on, set by the Mac, and it asks before every change. */
export function refusedModes(
  connectorId: string,
  principal: 'bot' | 'external_client',
  t: Translate
): Refused {
  if (!isAppleSource(connectorId)) {
    return {}
  }
  const asks = t('settings.connections.apple.alwaysAsks', 'This Mac asks before each change')
  if (principal === 'external_client') {
    return { auto_write: asks }
  }
  if (APPLE_GRANT_MODES[connectorId] === 'read') {
    const readOnly = t('settings.connections.apple.readOnly', 'Knotport only reads this')
    return { ask_on_write: readOnly, auto_write: readOnly }
  }
  return { read: asks, auto_write: asks }
}
