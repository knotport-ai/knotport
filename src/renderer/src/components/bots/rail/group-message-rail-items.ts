import type { Bot } from '../../../../../shared/bot-types'
import type {
  GroupConversationView,
  MessageView
} from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import { buildDiscussionLookup } from '../../people/delegations/discussion-of-message'
import { extractBotGroupRailItems } from './bot-group-message-rail-items'
import {
  extractMentionedBotNames,
  formatGroupRailPromptPreview,
  formatGroupRailReplyPreview,
  GROUP_RAIL_MAX_TICKS,
  GROUP_RAIL_TICK_PITCH_PX,
  groupRailTickCapacity,
  parseRailTimestampMs,
  resolveDelegationRailItem,
  selectGroupRailTicks,
  type GroupMessageRailItem,
  type GroupRailRequestKind,
  type GroupRailSenderRole
} from './group-message-rail-types'

export {
  extractBotGroupRailItems,
  formatGroupRailPromptPreview,
  formatGroupRailReplyPreview,
  GROUP_RAIL_MAX_TICKS,
  GROUP_RAIL_TICK_PITCH_PX,
  groupRailTickCapacity,
  selectGroupRailTicks,
  type GroupMessageRailItem,
  type GroupRailRequestKind,
  type GroupRailSenderRole
}

function isUcpMetadata(metadata: Record<string, unknown> | undefined): boolean {
  if (!metadata) {
    return false
  }
  if (
    typeof metadata.ucp_resource_id === 'string' ||
    typeof metadata.ucp_checkout_id === 'string' ||
    typeof metadata.ucp_negotiation_id === 'string'
  ) {
    return true
  }
  return typeof metadata.trigger_kind === 'string' && metadata.trigger_kind.startsWith('ucp_')
}

export function extractUnifiedGroupRailItems({
  group,
  accountId,
  messages,
  delegations = [],
  localBots = [],
  discussionStatus
}: {
  group: GroupConversationView
  accountId: AccountId
  messages: readonly MessageView[]
  delegations?: readonly DelegationView[]
  localBots?: readonly Bot[]
  /** How a discussion stands, shown until it has a result. */
  discussionStatus?: (delegation: DelegationView) => string | null
}): GroupMessageRailItem[] {
  const peopleById = new Map(group.members.map((member) => [member.accountId, member]))
  const botTargets = [
    ...group.botMembers.map((bot) => ({ id: bot.botId, name: bot.displayName })),
    ...localBots
      .filter((bot) => !group.botMembers.some((member) => member.botId === bot.id))
      .map((bot) => ({ id: bot.id, name: bot.name }))
  ]
  const botById = new Map(botTargets.map((bot) => [bot.id, bot.name]))

  const personOf = (id: AccountId): { name: string; avatarUrl: string | null } => {
    const member = peopleById.get(id)
    return { name: member?.displayName || id, avatarUrl: member?.avatarUrl ?? null }
  }
  const botName = (botId: string): string => botById.get(botId) ?? botId
  const discussionOf = buildDiscussionLookup(delegations)
  const items: GroupMessageRailItem[] = []
  const byMessageId = new Map<string, GroupMessageRailItem>()
  const coveredDelegationIds = new Set<string>()
  const coveredOriginMessageIds = new Set<string>()

  for (const message of messages) {
    if (
      message.kind === 'event' ||
      message.kind === 'bot_invite_request' ||
      message.senderKind === 'system'
    ) {
      continue
    }

    const discussion = discussionOf(message)
    if (discussion) {
      const status = discussionStatus?.(discussion)
      const item = resolveDelegationRailItem(discussion, accountId, personOf, botName)
      items.push({
        ...item,
        id: message.clientId,
        scrollKey: message.clientId,
        ...(status && !item.replyPreview ? { replyPreview: status } : {})
      })
      coveredDelegationIds.add(discussion.id)
      continue
    }

    if (message.senderKind === 'bot' || message.kind === 'bot_reply') {
      const replySnippet = formatGroupRailReplyPreview(message.body)
      if (!replySnippet) {
        continue
      }
      const triggerId =
        typeof message.metadata?.trigger_message_id === 'string'
          ? message.metadata.trigger_message_id
          : typeof message.metadata?.reply_to_message_id === 'string'
            ? message.metadata.reply_to_message_id
            : typeof message.metadata?.origin_message_id === 'string'
              ? message.metadata.origin_message_id
              : null
      const target = (triggerId ? byMessageId.get(triggerId) : undefined) ?? items.at(-1)
      if (target && !target.replyPreview) {
        target.replyPreview = replySnippet
      }
      continue
    }

    const person = peopleById.get(message.senderId)
    const isSelf = message.senderId === accountId
    const senderRole: GroupRailSenderRole = isSelf ? 'self' : 'member'
    const senderName = person?.displayName || message.senderId
    const mentionedBotNames = extractMentionedBotNames(message.body, message.mentions, botTargets)
    const delegationId =
      typeof message.metadata?.delegation_id === 'string' ? message.metadata.delegation_id : null
    if (delegationId) {
      coveredDelegationIds.add(delegationId)
    }
    if (message.kind === 'delegation' && message.serverId) {
      coveredOriginMessageIds.add(message.serverId)
    }

    const requestKind: GroupRailRequestKind =
      message.kind === 'delegation' || delegationId !== null
        ? 'delegation'
        : mentionedBotNames.length > 0 || isUcpMetadata(message.metadata)
          ? 'bot_request'
          : 'message'

    const rawPrompt =
      message.body.trim() ||
      (typeof message.metadata?.subject === 'string' ? message.metadata.subject : '')
    const item: GroupMessageRailItem = {
      id: message.clientId,
      scrollKey: message.clientId,
      senderId: message.senderId,
      senderName,
      ...(person?.avatarUrl ? { senderAvatarUrl: person.avatarUrl } : {}),
      isSelf,
      senderRole,
      requestKind,
      mentionedBotNames,
      promptPreview: formatGroupRailPromptPreview(rawPrompt),
      timestamp: parseRailTimestampMs(message.createdAt)
    }
    items.push(item)
    byMessageId.set(message.clientId, item)
    if (message.serverId) {
      byMessageId.set(message.serverId, item)
    }
  }

  for (const delegation of delegations) {
    if (
      coveredDelegationIds.has(delegation.id) ||
      coveredOriginMessageIds.has(delegation.originMessageId)
    ) {
      continue
    }
    items.push(resolveDelegationRailItem(delegation, accountId, personOf, botName))
  }

  return items
}
