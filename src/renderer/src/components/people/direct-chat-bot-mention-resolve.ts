import type { Bot } from '../../../../shared/bot-types'
import {
  BotIdSchema,
  type BotId,
  type DirectConversationView,
  type MessageMentionView
} from '../../../../shared/conversations/chat-view'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { AccountId } from '../../../../shared/conversations/people'
import type { PreviewBotDirectoryInspection } from '../../../../shared/conversations/bot-host-wire'
import {
  findBoundaryMentionIndex,
  selectBoundedPendingMentions,
  type TrackedMention
} from '../bots/tracked-mentions'

export function registeredDirectChatBots(
  bots: readonly Bot[],
  registeredIds: readonly BotId[],
  accountHostedBots?: PreviewBotDirectoryInspection['accountHostedBots']
): Bot[] {
  const registered = new Set<string>(registeredIds)
  return bots.flatMap((bot) => {
    if (bot.hostId === LOCAL_EXECUTION_HOST_ID && registered.has(bot.id)) {
      return [bot]
    }
    const hosted = accountHostedBots?.find((entry) => entry.botId === bot.id)
    return hosted ? [{ ...bot, name: hosted.displayName }] : []
  })
}

export function handleBareMention(event: React.KeyboardEvent<HTMLDivElement>, draft: string) {
  if (
    event.key !== 'Enter' ||
    event.shiftKey ||
    event.nativeEvent.isComposing ||
    draft.trim() !== '@'
  ) {
    return false
  }
  event.preventDefault()
  return true
}

export function mentionableDirectBotMembers(
  conversation: DirectConversationView | null,
  accountId: AccountId
) {
  return (conversation?.botMembers ?? []).filter(
    (bot) =>
      bot.membershipState === 'active' &&
      (bot.ownerAccountId === accountId ||
        (bot.mentionableBy === 'members' && bot.accessScope === 'participant_conversations'))
  )
}

export function resolveDirectMentionsForSend({
  trimmed,
  pendingMentions,
  trackedMentions,
  rawDraft,
  conversation,
  ownBots,
  accountId
}: {
  trimmed: string
  pendingMentions: readonly MessageMentionView[]
  trackedMentions?: readonly TrackedMention<MessageMentionView>[]
  rawDraft?: string
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
}): MessageMentionView[] | undefined {
  const activeMentionable = mentionableDirectBotMembers(conversation, accountId)
  const addressableIds = new Set<string>([
    ...ownBots.map((bot) => bot.id),
    ...activeMentionable.map((bot) => bot.botId)
  ])

  const matched: MessageMentionView[] = []
  const seenBotIds = new Set<string>()
  const coveredLabels = new Set<string>()

  const boundedPending = selectBoundedPendingMentions({
    trimmed,
    pendingMentions,
    trackedMentions,
    rawDraft
  })

  for (const m of boundedPending) {
    if (m.kind === 'bot') {
      // A revoked pick must not fall through to a different bot with the same name.
      if (m.label) {
        coveredLabels.add(m.label.trim().toLowerCase())
      }
      if (!addressableIds.has(m.botId) || seenBotIds.has(m.botId)) {
        continue
      }
      seenBotIds.add(m.botId)
    }
    matched.push(m)
  }

  // Fallback for manually typed `@BotName` without clicking the picker:
  // prefer the sender's own Bot first, then peer Bots in deterministic botId order,
  // and NEVER match two different Bots from a single `@name`.
  const manualCandidates: { botId: string; name: string; isOwn: boolean }[] = []
  const candidateIds = new Set<string>()
  for (const bot of ownBots) {
    if (!candidateIds.has(bot.id)) {
      candidateIds.add(bot.id)
      manualCandidates.push({ botId: bot.id, name: bot.name, isOwn: true })
    }
  }
  for (const bm of activeMentionable) {
    if (!candidateIds.has(bm.botId)) {
      candidateIds.add(bm.botId)
      manualCandidates.push({
        botId: bm.botId,
        name: bm.displayName,
        isOwn: bm.ownerAccountId === accountId
      })
    }
  }
  manualCandidates.sort((a, b) => {
    if (a.isOwn !== b.isOwn) {
      return a.isOwn ? -1 : 1
    }
    return a.botId.localeCompare(b.botId)
  })

  const lower = trimmed.toLowerCase()
  for (const candidate of manualCandidates) {
    const name = candidate.name.trim()
    const normalized = name.toLowerCase()
    if (!name || seenBotIds.has(candidate.botId) || coveredLabels.has(normalized)) {
      continue
    }
    if (findBoundaryMentionIndex(lower, normalized) !== -1) {
      const parsedId = BotIdSchema.safeParse(candidate.botId)
      if (!parsedId.success) {
        continue
      }
      seenBotIds.add(candidate.botId)
      coveredLabels.add(normalized)
      matched.push({ kind: 'bot', botId: parsedId.data, label: name })
    }
  }

  return matched.length > 0 ? matched : undefined
}
