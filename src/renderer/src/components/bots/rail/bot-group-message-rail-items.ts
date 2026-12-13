import type { Bot } from '../../../../../shared/bot-types'
import {
  botGroupTurnReplyText,
  type BotGroup,
  type BotGroupMessage
} from '../../../../../shared/bots/bot-group'
import type { BotGroupRoomRow } from '../../../../../shared/bots/bot-group-room-order'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import {
  extractMentionedBotNames,
  formatGroupRailPromptPreview,
  formatGroupRailReplyPreview,
  parseRailTimestampMs,
  resolveDelegationRailItem,
  uniqueRailNames,
  type GroupMessageRailItem,
  type GroupRailRequestKind,
  type GroupRailSenderRole
} from './group-message-rail-types'

function botGroupTurnReplies(
  message: BotGroupMessage,
  detachedRows: readonly BotGroupRoomRow[]
): string | undefined {
  for (const turn of message.turns) {
    const text = botGroupTurnReplyText(turn.reply, turn.answer)
    if (text) {
      const preview = formatGroupRailReplyPreview(text)
      if (preview) {
        return preview
      }
    }
  }
  for (const detached of detachedRows) {
    for (const turn of detached.turns) {
      const text = botGroupTurnReplyText(turn.reply, turn.answer)
      if (text) {
        const preview = formatGroupRailReplyPreview(text)
        if (preview) {
          return preview
        }
      }
    }
  }
  for (const ask of message.remoteAsks ?? []) {
    if (ask.reply?.kind === 'answer') {
      const preview = formatGroupRailReplyPreview(ask.reply.text)
      if (preview) {
        return preview
      }
    }
  }
  return undefined
}

export function extractBotGroupRailItems({
  group,
  bots,
  messages,
  delegations = [],
  viewerAccountId = null,
  viewerDisplayName = 'You',
  groupMembers = []
}: {
  group: BotGroup | undefined
  bots: readonly Bot[]
  messages: readonly BotGroupRoomRow[]
  delegations?: readonly DelegationView[]
  viewerAccountId?: AccountId | null
  viewerDisplayName?: string
  groupMembers?: readonly { accountId: AccountId; displayName: string; avatarUrl: string | null }[]
}): GroupMessageRailItem[] {
  const botTargets = group
    ? [
        ...bots
          .filter((bot) => group.members.some((member) => member.botId === bot.id))
          .map((bot) => ({ id: bot.id, name: bot.name })),
        ...(group.remoteMembers ?? []).map((member) => ({
          id: `remote:${member.environmentId}:${member.botId}`,
          name: member.name
        }))
      ]
    : bots.map((bot) => ({ id: bot.id, name: bot.name }))
  const botById = new Map(botTargets.map((bot) => [bot.id, bot.name]))
  const memberById = new Map(groupMembers.map((member) => [member.accountId, member]))

  const detachedBySequence = new Map<number, BotGroupRoomRow[]>()
  for (const row of messages) {
    if (row.detached) {
      const list = detachedBySequence.get(row.sequence) ?? []
      list.push(row)
      detachedBySequence.set(row.sequence, list)
    }
  }

  const items: GroupMessageRailItem[] = []
  for (const message of messages) {
    if (message.detached) {
      continue
    }

    const isOwner = message.author.kind === 'owner'
    const isStandaloneBotEntry =
      !isOwner &&
      (message.fromItems === true ||
        message.fromReports === true ||
        message.requester !== undefined)
    if (!isOwner && !isStandaloneBotEntry) {
      continue
    }

    const detachedRows = detachedBySequence.get(message.sequence) ?? []
    const replyPreview = botGroupTurnReplies(message, detachedRows)

    if (isOwner) {
      const externalActor = message.triggeredBy?.actor?.trim()
      const isSelf = !externalActor
      const senderRole: GroupRailSenderRole = isSelf ? 'self' : 'member'
      const senderId = isSelf
        ? (viewerAccountId ?? 'owner')
        : (message.triggeredBy?.actorId ?? externalActor)
      const senderName = isSelf ? viewerDisplayName : externalActor

      const textMentions = extractMentionedBotNames(message.text, undefined, botTargets)
      const explicitTurnBots = message.turns
        .filter((turn) => !turn.joinedIn && !turn.revoked)
        .map((turn) => turn.botName)
      const remoteAskBots = (message.remoteAsks ?? []).map((ask) => ask.name)
      const mentionedBotNames = uniqueRailNames([
        ...textMentions,
        ...(textMentions.length === 0 ? explicitTurnBots : []),
        ...remoteAskBots
      ])

      const requestKind: GroupRailRequestKind =
        mentionedBotNames.length > 0 ||
        message.turns.some((turn) => !turn.joinedIn) ||
        (message.remoteAsks?.length ?? 0) > 0
          ? 'bot_request'
          : 'message'

      const promptSource = message.automationRun
        ? message.automationRun.automation.name
        : message.text

      items.push({
        id: message.id,
        scrollKey: message.id,
        senderId,
        senderName,
        isSelf,
        senderRole,
        requestKind,
        mentionedBotNames,
        promptPreview: formatGroupRailPromptPreview(promptSource),
        ...(replyPreview ? { replyPreview } : {}),
        timestamp: parseRailTimestampMs(message.createdAt)
      })
      continue
    }

    const botAuthor = message.author
    const botId = botAuthor.kind === 'bot' ? botAuthor.id : message.id
    const botName = botAuthor.kind === 'bot' ? botAuthor.name : message.id
    const mentionedBotNames = uniqueRailNames([
      ...extractMentionedBotNames(message.text, undefined, botTargets),
      ...message.turns.map((turn) => turn.botName)
    ])
    const fallbackPrompt = message.requester ? `${message.requester.name} → ${botName}` : botName

    items.push({
      id: message.id,
      scrollKey: message.id,
      senderId: botId,
      senderName: botName,
      isSelf: false,
      senderRole: 'bot',
      requestKind: message.requester ? 'delegation' : 'bot_request',
      mentionedBotNames,
      promptPreview: formatGroupRailPromptPreview(message.text.trim() || fallbackPrompt),
      ...(replyPreview ? { replyPreview } : {}),
      timestamp: parseRailTimestampMs(message.createdAt)
    })
  }

  for (const delegation of delegations) {
    items.push(
      resolveDelegationRailItem(
        delegation,
        viewerAccountId,
        (id) => {
          const member = memberById.get(id)
          return { name: member?.displayName || id, avatarUrl: member?.avatarUrl ?? null }
        },
        (botId) => botById.get(botId) ?? bots.find((bot) => bot.id === botId)?.name ?? botId
      )
    )
  }

  return items
}
