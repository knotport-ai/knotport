// The 1:1 chat's header with its Private mode and private follow-ups controls.
import type { PrivateCopilotConversationSnapshot } from '../../../../shared/conversations/private-copilot'
import { PrivateCopilotHeaderToggle } from '../conversations/private-copilot/PrivateCopilotHeaderToggle'
import type { usePrivateCopilotTrayState } from '../conversations/private-copilot/use-private-copilot-tray-state'
import { ContactChatHeader } from './ContactChatChrome'
import type { ContactView } from './people-view-model'
import { PrivateModeHeaderControl } from './private-mode/PrivateModeHeaderControl'
import type { usePrivateModeChat } from './private-mode/use-private-mode-chat'

export function ContactChatFloatingHeader({
  person,
  light,
  peerUnavailable,
  privateMode,
  copilot
}: {
  person: ContactView
  light: boolean
  peerUnavailable: boolean
  privateMode: ReturnType<typeof usePrivateModeChat>
  /** The private follow-ups toggle, where this chat offers them. */
  copilot: {
    snapshot: PrivateCopilotConversationSnapshot | null
    tray: ReturnType<typeof usePrivateCopilotTrayState>
  } | null
}): React.JSX.Element {
  return (
    <ContactChatHeader
      person={person}
      light={light}
      peerUnavailable={peerUnavailable}
      privateModeActive={privateMode.enabled}
      peerPrivateActive={privateMode.peerPrivateActive}
      onSwitchToPrivate={privateMode.switchToPrivate}
      privateCopilotControl={
        copilot ? (
          <PrivateCopilotHeaderToggle
            enabled={copilot.snapshot?.config.enabled ?? false}
            paused={copilot.snapshot?.config.paused ?? false}
            pendingCount={copilot.tray.pendingCount}
            open={copilot.tray.isOpen}
            onToggle={copilot.tray.toggleFromHeader}
          />
        ) : null
      }
      privateModeControl={<PrivateModeHeaderControl {...privateMode.headerProps} />}
    />
  )
}
