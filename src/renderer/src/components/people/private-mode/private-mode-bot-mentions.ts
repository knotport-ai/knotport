// Pure mention resolution and peer-allowed Bot projection helpers for Private Mode.
import type { Bot } from '../../../../../shared/bot-types'
import {
  BotIdSchema,
  type DirectConversationView
} from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import {
  findBoundaryMentionIndex,
  selectBoundedPendingMentions,
  type TrackedMention
} from '../../bots/tracked-mentions'
import type { MentionLabelHint } from '../message-mention-segments'
import type { DirectMentionCandidate } from '../use-direct-chat-bot-mentions'
import type { PrivateBotPermissionRecord, PrivateMessageMention } from './private-mode-types'

export function buildPrivateMentionCandidates(args: {
  query: string
  ownBots: readonly Bot[]
  peerAllowedBots: readonly PeerAllowedPrivateBot[]
  configuredBotIds: ReadonlySet<string>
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
      inChat: args.configuredBotIds.has(bot.id),
      ownerName: null,
      localBot: bot
    })
  }
  for (const peerBot of args.peerAllowedBots) {
    if (seen.has(peerBot.botId) || (q !== '' && !peerBot.name.toLowerCase().includes(q))) {
      continue
    }
    seen.add(peerBot.botId)
    list.push({
      botId: peerBot.botId,
      name: peerBot.name,
      isOwn: false,
      inChat: true,
      ownerName: args.personName,
      remoteBot: peerBot.remoteBot
    })
  }
  return list
}

export function buildPrivateMentionHints(args: {
  personName: string
  peerAllowedBots: readonly PeerAllowedPrivateBot[]
  ownBots: readonly Bot[]
}): MentionLabelHint[] {
  return [
    { kind: 'person', label: args.personName },
    ...args.peerAllowedBots
      .filter((b) => Boolean(b.name))
      .map((b) => ({ kind: 'bot' as const, label: b.name })),
    ...args.ownBots
      .filter((b) => Boolean(b.name))
      .map((b) => ({ kind: 'bot' as const, label: b.name }))
  ]
}

export type PeerAllowedPrivateBot = {
  botId: string
  name: string
  remoteBot?: NonNullable<DirectConversationView['botMembers']>[number]
}

export function buildPeerAllowedPrivateBots(args: {
  accountId?: AccountId
  personId: AccountId
  peerEndpointId: string
  conversation: DirectConversationView | null
  privateBots: readonly PrivateBotPermissionRecord[]
}): PeerAllowedPrivateBot[] {
  const { accountId, personId, peerEndpointId, conversation, privateBots } = args
  const map = new Map<string, PeerAllowedPrivateBot>()
  for (const bm of conversation?.botMembers ?? []) {
    if (
      bm.membershipState === 'active' &&
      bm.mentionableBy === 'members' &&
      (!accountId || bm.ownerAccountId !== accountId)
    ) {
      map.set(bm.botId, { botId: bm.botId, name: bm.displayName, remoteBot: bm })
    }
  }
  for (const pb of privateBots) {
    if (pb.ownerEndpointId !== peerEndpointId) {
      continue
    }
    if (pb.mentionableBy !== 'members') {
      map.delete(pb.botId)
      continue
    }
    const parsedBotId = BotIdSchema.safeParse(pb.botId)
    const existing = map.get(pb.botId)
    map.set(pb.botId, {
      botId: pb.botId,
      name: pb.botName,
      remoteBot:
        existing?.remoteBot ??
        (parsedBotId.success
          ? {
              kind: 'bot',
              botId: parsedBotId.data,
              ownerAccountId: personId,
              invitedByAccountId: personId,
              displayName: pb.botName,
              avatarDescriptor: {
                source: pb.avatar?.source === 'uploaded' ? 'uploaded' : 'generated',
                style: 'gaze-3d',
                seed: pb.avatar?.seed ?? pb.botId,
                rendererVersion: 'gaze-3d-v1',
                uploadedAsset: pb.avatar?.uploadedAsset ?? null,
                version: 1
              },
              agentKind: 'claude',
              accessScope: 'participant_conversations',
              membershipState: 'active',
              speakingMode: 'when_mentioned',
              mentionableBy: 'members',
              hostOnline: true,
              joinedAt: pb.updatedAt,
              leftAt: null
            }
          : undefined)
    })
  }
  return Array.from(map.values())
}

export function resolvePrivateMentionsForSend(args: {
  trimmed: string
  pendingMentions: readonly PrivateMessageMention[]
  trackedMentions?: readonly TrackedMention<PrivateMessageMention>[]
  rawDraft?: string
  ownBots: readonly Bot[]
  peerAllowedBots: readonly { botId: string; name: string }[]
}): PrivateMessageMention[] | undefined {
  const { trimmed, pendingMentions, trackedMentions, rawDraft, ownBots, peerAllowedBots } = args
  const ownBotIds = new Set(ownBots.map((b) => b.id))
  const peerBotIds = new Set(peerAllowedBots.map((b) => b.botId))
  const matched: PrivateMessageMention[] = []
  const seenBotIds = new Set<string>()
  const coveredLabels = new Set<string>()

  const boundedPending = selectBoundedPendingMentions({
    trimmed,
    pendingMentions,
    trackedMentions,
    rawDraft
  })

  for (const mention of boundedPending) {
    if (mention.kind === 'bot' && mention.botId) {
      if (!ownBotIds.has(mention.botId) && !peerBotIds.has(mention.botId)) {
        continue
      }
      if (seenBotIds.has(mention.botId)) {
        continue
      }
      seenBotIds.add(mention.botId)
      if (mention.label) {
        coveredLabels.add(mention.label.trim().toLowerCase())
      }
      matched.push(mention)
    }
  }

  // Prefer sender's own Bots before peer Bots, deterministic by botId, never matching two Bots for one `@name`.
  const searchable: { botId: string; name: string; isOwn: boolean }[] = [
    ...ownBots.map((b) => ({ botId: b.id, name: b.name, isOwn: true })),
    ...peerAllowedBots
      .filter((b) => !ownBotIds.has(b.botId))
      .map((b) => ({ botId: b.botId, name: b.name, isOwn: false }))
  ].sort((a, b) => {
    if (a.isOwn !== b.isOwn) {
      return a.isOwn ? -1 : 1
    }
    return a.botId.localeCompare(b.botId)
  })

  const lower = trimmed.toLowerCase()
  for (const bot of searchable) {
    const name = bot.name.trim()
    const normalized = name.toLowerCase()
    if (!name || seenBotIds.has(bot.botId) || coveredLabels.has(normalized)) {
      continue
    }
    if (findBoundaryMentionIndex(lower, normalized) !== -1) {
      seenBotIds.add(bot.botId)
      coveredLabels.add(normalized)
      matched.push({ kind: 'bot', botId: bot.botId, label: name })
    }
  }

  return matched.length > 0 ? matched : undefined
}
