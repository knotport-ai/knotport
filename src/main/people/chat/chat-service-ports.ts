import type {
  ChatChangedEvent,
  ChatSnapshot,
  GroupJoinRequestsChangedEvent
} from '../../../shared/conversations/chat-view'
import type { ChatSessionRunnerPorts } from './chat-session-runner'

export type ChatServicePorts = ChatSessionRunnerPorts & {
  account: () => string | null
  onChanged: (event: ChatChangedEvent) => void
  onCollaborationChanged?: (accountId: string, collections: unknown) => void
  /** One of this account's own contact remarks changed, possibly on another device. */
  onContactRemarkUpdated?: (accountId: string) => void
  /** Someone asked to join a group this account runs, or an admin answered. */
  onJoinRequestsChanged?: (event: GroupJoinRequestsChangedEvent) => void
  onAccountDeleted?: () => void
  refreshBotDirectory?: (manual: boolean) => Promise<void>
  rebindBots?: (replaceUnreadableKey: boolean) => Promise<boolean>
  botDirectory?: () => Extract<ChatSnapshot, { status: 'ready' }>['botDirectory']
}
