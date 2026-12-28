// One timeline item per message or card people see in a 1:1 or group chat, oldest first.
import type { Bot } from '../../../../../shared/bot-types'
import { chatAttachmentPreviews } from '../../../../../shared/conversations/chat-attachment-preview'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import { parseForwardedMessage } from '../../forward-message/forwarded-message-model'
import type { TimelineItem } from '../../native-chat/viewport/timeline/timeline-item'
import { buildDiscussionLookup } from '../../people/delegations/discussion-of-message'
import { timelineDelegationDecision, timelineDelegationSearchText } from './timeline-delegation'
import { timelineBotText, timelinePersonText, timelineTimestamp } from './timeline-preview-text'

/** Who can appear in the timeline; a group satisfies it as is, a 1:1 chat lists its two people. */
export type TimelineRoster = {
  members: readonly { accountId: AccountId; displayName: string }[]
  botMembers: readonly { botId: string; displayName: string }[]
}

export const personSenderKey = (id: string): string => `member:${id}`
export const botSenderKey = (id: string): string => `bot:${id}`

/** The text a message is known by: a forward's own note or content, then its body, then its subject. */
function messageText(message: MessageView): string {
  const forwarded = parseForwardedMessage(message.body, message.metadata)
  const text = forwarded ? (forwarded.note ?? forwarded.body) : message.body.trim()
  return text || (typeof message.metadata?.subject === 'string' ? message.metadata.subject : '')
}

const holdsFile = (message: MessageView): boolean =>
  chatAttachmentPreviews(message.metadata).some(
    ({ kind }) => kind === 'file' || kind === 'image' || kind === 'video'
  )

const drawsNoMessage = (message: MessageView): boolean =>
  message.deletedAt !== undefined ||
  message.kind === 'event' ||
  message.kind === 'bot_invite_request' ||
  message.senderKind === 'system'

/** Whether these are a person's own words. */
const isHumanRequest = (message: MessageView): boolean =>
  message.senderKind === 'person' && !message.senderBotId && message.kind !== 'bot_reply'

export function conversationTimelineItems({
  roster,
  accountId,
  messages,
  delegations = [],
  delegationsAreCards = false,
  localBots = [],
  attachmentText
}: {
  roster: TimelineRoster
  accountId: AccountId
  messages: readonly MessageView[]
  delegations?: readonly DelegationView[]
  /** A 1:1 chat draws every delegation as its card; a group draws one a person worded as their message. */
  delegationsAreCards?: boolean
  localBots?: readonly Bot[]
  /** Names the attachments of a message without a caption; empty when it has none. */
  attachmentText: (message: MessageView) => string
}): TimelineItem[] {
  const people = new Map(roster.members.map((member) => [member.accountId, member.displayName]))
  const bots = new Map<string, string>([
    ...localBots.map((bot) => [bot.id, bot.name] as const),
    ...roster.botMembers.map((bot) => [bot.botId, bot.displayName] as const)
  ])
  const personSender = (id: AccountId) => ({
    senderKey: personSenderKey(id),
    senderName: people.get(id) || id
  })
  const botSender = (id: string) => ({
    senderKey: botSenderKey(id),
    senderName: bots.get(id) || 'Bot'
  })
  const discussionOf = buildDiscussionLookup(delegations)
  // A bot's delegation, or one with no words of its own, is known by the delegation it opened.
  const delegationShownBy = (message: MessageView): DelegationView | undefined =>
    message.kind === 'delegation' &&
    (delegationsAreCards || message.senderKind === 'bot' || !message.body.trim())
      ? delegations.find(
          ({ id, originMessageId }) =>
            originMessageId === message.serverId || id === message.metadata?.delegation_id
        )
      : undefined

  const items: TimelineItem[] = []
  for (const message of messages) {
    if (drawsNoMessage(message)) {
      continue
    }
    const place = { id: message.clientId, rowId: message.clientId, slotIndex: 0 }
    const delegation = discussionOf(message) ?? delegationShownBy(message)
    if (delegation) {
      // Whoever opened it, the row shows its card and not their words: only a search goes to it.
      const { fromBotId } = delegation
      items.push({
        ...place,
        ...(delegation.fromKind === 'bot' && fromBotId
          ? botSender(fromBotId)
          : personSender(delegation.fromAccountId)),
        timestamp: timelineTimestamp(message.createdAt),
        text: timelinePersonText(delegation.subject),
        readSearchText: () => timelineDelegationSearchText(delegation),
        decision: timelineDelegationDecision(delegation, accountId)
      })
      continue
    }
    const isBot = message.senderKind === 'bot' || message.kind === 'bot_reply'
    const words = messageText(message)
    const text =
      (isBot ? timelineBotText(words) : timelinePersonText(words)) || attachmentText(message)
    if (!text) {
      continue
    }
    items.push({
      ...place,
      ...(isBot
        ? botSender(message.senderBotId ?? message.senderId)
        : personSender(message.senderId)),
      timestamp: timelineTimestamp(message.createdAt),
      text,
      readSearchText: () => words,
      hasFile: holdsFile(message),
      humanRequest: isHumanRequest(message)
    })
  }
  return items
}
