import type { Bot } from '../../../../shared/bot-types'
import {
  BotIdSchema,
  type BotId,
  type DirectConversationView,
  type GroupBotMemberView,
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

export function isLocalUnpausedBot(bot: Pick<Bot, 'hostId' | 'paused'>): boolean {
  return (!bot.hostId || bot.hostId === LOCAL_EXECUTION_HOST_ID) && !bot.paused
}

/**
 * Local-first mention eligibility: local unpaused bots are always immediately selectable unless
 * this host explicitly disabled bot hosting or Preview enrollment restricts admission.
 */
export function localFirstDirectChatBots(
  bots: readonly Bot[],
  options: {
    registeredIds: readonly BotId[]
    accountHostedBots?: PreviewBotDirectoryInspection['accountHostedBots']
    previewEnrollment?: boolean
    off?: boolean
    peerOwnedBotIds?: ReadonlySet<string>
  }
): Bot[] {
  if (options.off) {
    return []
  }
  if (options.previewEnrollment) {
    return registeredDirectChatBots(bots, options.registeredIds, options.accountHostedBots)
  }
  return bots.filter((bot) => isLocalUnpausedBot(bot) && !options.peerOwnedBotIds?.has(bot.id))
}

export function resolveLocalDirectMentionOwnBots(args: {
  bots: readonly Bot[]
  conversation: DirectConversationView | null
  accountId: AccountId
  registeredIds: readonly BotId[]
  accountHostedBots?: PreviewBotDirectoryInspection['accountHostedBots']
  previewEnrollment?: boolean
  off?: boolean
}): Bot[] {
  const peerOwnedBotIds = new Set<string>()
  for (const bm of args.conversation?.botMembers ?? []) {
    if (bm.membershipState === 'active' && bm.ownerAccountId !== args.accountId) {
      peerOwnedBotIds.add(bm.botId)
    }
  }
  return localFirstDirectChatBots(args.bots, {
    registeredIds: args.registeredIds,
    accountHostedBots: args.accountHostedBots,
    previewEnrollment: args.previewEnrollment,
    off: args.off,
    peerOwnedBotIds
  })
}

export type DirectMentionCandidate = {
  botId: string
  name: string
  isOwn: boolean
  inChat: boolean
  ownerName: string | null
  accountHosted?: boolean
  localBot?: Bot
  remoteBot?: GroupBotMemberView
}

export function buildDirectMentionCandidates(args: {
  query: string
  ownBots: readonly Bot[]
  invitedBotIds: ReadonlySet<string>
  accountHostedBots?: PreviewBotDirectoryInspection['accountHostedBots']
  conversation: DirectConversationView | null
  accountId: AccountId
  personName: string
}): DirectMentionCandidate[] {
  const q = args.query.trim().toLowerCase()
  const list: DirectMentionCandidate[] = []
  const seen = new Set<string>()
  for (const bot of args.ownBots) {
    if (q !== '' && !bot.name.toLowerCase().includes(q)) {
      continue
    }
    seen.add(bot.id)
    list.push({
      botId: bot.id,
      name: bot.name,
      isOwn: true,
      inChat: args.invitedBotIds.has(bot.id),
      ownerName: null,
      accountHosted: args.accountHostedBots?.some((entry) => entry.botId === bot.id),
      localBot: bot
    })
  }
  for (const bm of mentionableDirectBotMembers(args.conversation, args.accountId)) {
    const isOwn = bm.ownerAccountId === args.accountId
    if (seen.has(bm.botId) || (q !== '' && !bm.displayName.toLowerCase().includes(q))) {
      continue
    }
    seen.add(bm.botId)
    list.push({
      botId: bm.botId,
      name: bm.displayName,
      isOwn,
      inChat: true,
      ownerName: isOwn ? null : args.personName,
      remoteBot: bm
    })
  }
  return list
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
