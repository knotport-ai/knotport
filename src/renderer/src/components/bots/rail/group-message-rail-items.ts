import type { Bot } from '../../../../../shared/bot-types'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import { parseForwardedMessage } from '../../forward-message/forwarded-message-model'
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

/** Who can appear in the rail; a group satisfies it as is, a 1:1 chat lists its two people. */
export type RailRoster = {
  members: readonly { accountId: AccountId; displayName: string; avatarUrl: string | null }[]
  botMembers: readonly { botId: string; displayName: string }[]
}

/** The text a message is known by: a forward's own note or content, then its body, then its subject. */
function railMessageText(message: MessageView): string {
  const forwarded = parseForwardedMessage(message.body, message.metadata)
  const text = forwarded ? (forwarded.note ?? forwarded.body) : message.body.trim()
  return text || (typeof message.metadata?.subject === 'string' ? message.metadata.subject : '')
}

function railTriggerMessageId(message: MessageView): string | null {
  const { trigger_message_id, reply_to_message_id, origin_message_id } = message.metadata ?? {}
  for (const id of [trigger_message_id, reply_to_message_id, origin_message_id]) {
    if (typeof id === 'string') {
      return id
    }
  }
  return null
}

export function extractUnifiedGroupRailItems({
  group,
  accountId,
  messages,
  delegations = [],
  localBots = [],
  attachmentText,
  discussionStatus
}: {
  group: RailRoster
  accountId: AccountId
  messages: readonly MessageView[]
  delegations?: readonly DelegationView[]
  localBots?: readonly Bot[]
  /** Names the attachments of a message without a caption; empty when it has none. */
  attachmentText: (message: MessageView) => string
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
  // A bot's delegation, or one with no words of its own, is known by the delegation it opened.
  const delegationShownBy = (message: MessageView): DelegationView | undefined =>
    message.kind === 'delegation' && (message.senderKind === 'bot' || !message.body.trim())
      ? delegations.find(
          ({ id, originMessageId }) =>
            originMessageId === message.serverId || id === message.metadata?.delegation_id
        )
      : undefined
  const items: GroupMessageRailItem[] = []
  const byMessageId = new Map<string, GroupMessageRailItem>()
  const coveredDelegationIds = new Set<string>()
  const coveredOriginMessageIds = new Set<string>()

  const add = (message: MessageView, item: GroupMessageRailItem): void => {
    items.push(item)
    byMessageId.set(message.clientId, item)
    if (message.serverId) {
      byMessageId.set(message.serverId, item)
    }
  }

  for (const message of messages) {
    if (
      message.deletedAt !== undefined ||
      message.kind === 'event' ||
      message.kind === 'bot_invite_request' ||
      message.senderKind === 'system'
    ) {
      continue
    }

    const delegation = discussionOf(message) ?? delegationShownBy(message)
    if (delegation) {
      const status = discussionStatus?.(delegation)
      const item = resolveDelegationRailItem(delegation, accountId, personOf, botName)
      items.push({
        ...item,
        id: message.clientId,
        scrollKey: message.clientId,
        ...(status && !item.replyPreview ? { replyPreview: status } : {})
      })
      coveredDelegationIds.add(delegation.id)
      continue
    }

    if (message.senderKind === 'bot' || message.kind === 'bot_reply') {
      const replyText = railMessageText(message)
      const replySnippet = formatGroupRailReplyPreview(replyText) || attachmentText(message)
      if (!replySnippet) {
        continue
      }
      const triggerId = railTriggerMessageId(message)
      const previous = items.at(-1)
      const target =
        (triggerId ? byMessageId.get(triggerId) : undefined) ??
        (previous?.senderRole === 'bot' ? undefined : previous)
      if (target && !target.replyPreview) {
        target.replyPreview = replySnippet
        continue
      }
      // The prompt already shows another reply, or is not loaded: this one is its own stop.
      const botId = message.senderBotId ?? message.senderId
      add(message, {
        id: message.clientId,
        scrollKey: message.clientId,
        senderId: botId,
        senderName: botById.get(botId) ?? 'Bot',
        isSelf: false,
        senderRole: 'bot',
        requestKind: 'message',
        mentionedBotNames: [],
        promptPreview: replySnippet,
        timestamp: parseRailTimestampMs(message.createdAt)
      })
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

    const promptPreview =
      formatGroupRailPromptPreview(railMessageText(message)) || attachmentText(message)
    if (!promptPreview && requestKind === 'message') {
      continue
    }
    add(message, {
      id: message.clientId,
      scrollKey: message.clientId,
      senderId: message.senderId,
      senderName,
      ...(person?.avatarUrl ? { senderAvatarUrl: person.avatarUrl } : {}),
      isSelf,
      senderRole,
      requestKind,
      mentionedBotNames,
      promptPreview,
      timestamp: parseRailTimestampMs(message.createdAt)
    })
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
