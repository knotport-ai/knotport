import type { ChatSnapshot, GroupBotMemberView } from '../../../shared/conversations/chat-view'
import type { ScopedSharedBotPendingApproval } from './shared-bot-pending-approvals'

export function isActivePeopleBotMember(
  snapshot: ChatSnapshot,
  accountId: string,
  conversationId: string,
  botId: string
): boolean {
  if (snapshot.status !== 'ready' || snapshot.accountId !== accountId) {
    return false
  }
  const ownsBot = (bot: GroupBotMemberView) =>
    bot.botId === botId && bot.ownerAccountId === accountId && bot.membershipState === 'active'
  const group = snapshot.groups?.find(({ id }) => id === conversationId)
  if (group) {
    return (
      !group.closedAt &&
      group.members.some(
        (member) => member.accountId === accountId && member.membershipState === 'active'
      ) &&
      group.botMembers.some(ownsBot)
    )
  }
  const direct = Object.values(snapshot.conversationsByPeer).find(
    (conversation) => conversation?.id === conversationId
  )
  return Boolean(direct?.peerActive && direct.botMembers?.some(ownsBot))
}

export function canAccessSharedBotApproval(
  snapshot: ChatSnapshot,
  accountId: string | null,
  entry: ScopedSharedBotPendingApproval,
  allowsPrivate: (entry: ScopedSharedBotPendingApproval) => boolean
): boolean {
  if (!accountId || entry.ownerAccountId !== accountId) {
    return false
  }
  return (
    isActivePeopleBotMember(snapshot, accountId, entry.conversationId, entry.botId) ||
    allowsPrivate(entry)
  )
}
