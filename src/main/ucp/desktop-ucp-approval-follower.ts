// The desktop's `UcpApprovalBridge`: Needs you Items in the bot's People chat, found again by their
// `ucp_order` link, with what each checkout belongs to kept in the profile's data folder.
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { BotId, ConversationId } from '../../shared/conversations/chat-view'
import type { AccountId } from '../../shared/conversations/people'
import { resolveDesktopConversationInfo } from '../bots/shared-groups/desktop-shared-group-bot-context'
import type { SharedGroupBotItemsPort } from '../bots/shared-groups/shared-group-bot-item-projector'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import type { ChatService } from '../people/chat/chat-service'
import { UcpApprovalBridge } from './ucp-approval-bridge'
import {
  createFilePendingApprovalStore,
  createUcpApprovalFollower,
  type UcpApprovalFollower
} from './ucp-approval-runtime'
import { resolveUcpService } from './ucp-service-slot'

const PENDING_APPROVALS_FILE = 'ucp-pending-approvals.json'

export function createDesktopUcpApprovalFollower(args: {
  chat: ChatService
  botItems: SharedGroupBotItemsPort
  listBots: () => readonly Bot[]
  ensureMemberSessionId: (conversationId: ConversationId, botId: BotId) => Promise<string>
  resolveAccountName?: (accountId: AccountId) => string | null
}): UcpApprovalFollower {
  const ownerAccountId = (): AccountId | null => {
    const snap = args.chat.snapshot()
    return snap.status === 'ready' ? snap.accountId : null
  }
  const bridge = new UcpApprovalBridge({
    items: args.botItems,
    findItemByCheckoutId: (checkoutId, botId, scope) =>
      args.botItems.findByLink?.('ucp_order', checkoutId, botId, scope) ?? null,
    ownerAccountId,
    resolveConversationInfo: (conversationId) =>
      resolveDesktopConversationInfo(args.chat, conversationId, args.resolveAccountName),
    resolveMemberSessionId: args.ensureMemberSessionId
  })
  const store = createFilePendingApprovalStore(() =>
    join(getProfileUserDataPath(), PENDING_APPROVALS_FILE)
  )
  return createUcpApprovalFollower({
    bridge,
    ownerAccountId,
    isLocalBot: (botId) =>
      args.listBots().some((bot) => bot.id === botId && (!bot.hostId || bot.hostId === 'local')),
    resolveService: () => resolveUcpService(),
    store
  })
}
