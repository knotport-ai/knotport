import { FilePenLine, KeyRound, Lock, LockOpen, type LucideIcon } from 'lucide-react-native'
import {
  AGENT_CHAT_PERMISSION_MODE_ICON_NAMES,
  isAgentChatPermissionMode
} from '../../../../../../src/shared/agent-launch/permissions/agent-chat-permission-mode'
import type { MobilePalette } from '../../../../theme/mobile-theme'

export function permissionChoiceColor(
  colors: MobilePalette,
  value: string | undefined
): string | undefined {
  return value === 'full-access' ? colors.statusAmber : undefined
}

export function permissionModeIcon(value: string): LucideIcon | undefined {
  if (!isAgentChatPermissionMode(value)) {
    return undefined
  }
  switch (AGENT_CHAT_PERMISSION_MODE_ICON_NAMES[value]) {
    case 'Lock':
      return Lock
    case 'FilePenLine':
      return FilePenLine
    case 'KeyRound':
      return KeyRound
    case 'LockOpen':
      return LockOpen
  }
}

export function permissionChoiceLeading(
  colors: MobilePalette,
  value: string
): React.JSX.Element | null {
  const Icon = permissionModeIcon(value)
  return Icon ? (
    <Icon
      size={18}
      color={permissionChoiceColor(colors, value) ?? colors.textSecondary}
      strokeWidth={2.2}
    />
  ) : null
}
