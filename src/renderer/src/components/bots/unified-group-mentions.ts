// Pure helpers for group `@` mentions and 1:1 DM own-bot `@` mentions.
import { BotIdSchema } from '../../../../shared/conversations/chat-view'
import type { Bot } from '../../../../shared/bot-types'
import type {
  BotId,
  GroupBotMemberView,
  GroupConversationView,
  GroupPersonMemberView,
  MessageMentionView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import type { MentionLabelHint } from '../people/message-mention-segments'
import {
  findBoundaryMentionIndex,
  isMentionPrefix,
  selectBoundedPendingMentions,
  type TrackedMention
} from './tracked-mentions'

export type MentionTrigger = {
  start: number
  end: number
  query: string
}

/** Extract an active `@query` mention trigger immediately preceding `caret`. */
export function extractMentionQuery(
  text: string,
  caret: number,
  picked: readonly TrackedMention<unknown>[] = []
): MentionTrigger | null {
  const before = text.slice(0, caret)
  const atIndex = Math.max(before.lastIndexOf('@'), before.lastIndexOf('\uff20'))
  // A picked name may contain spaces. Its @ stays in the draft, but it
  // no longer starts a search. Editing the token itself drops the tracked range.
  if (atIndex === -1 || picked.some(({ start, end }) => start <= atIndex && atIndex < end)) {
    return null
  }
  if (!isMentionPrefix(before[atIndex - 1])) {
    return null
  }
  const query = before.slice(atIndex + 1)
  if (/[\n\r]/.test(query) || query.length > 48) {
    return null
  }
  return { start: atIndex, end: caret, query }
}

/** Replace the active `@query` span with `@<name> ` and return the next text and caret. */
export function applyMentionReplacement(
  text: string,
  trigger: MentionTrigger,
  name: string
): { text: string; caret: number } {
  const inserted = `@${name} `
  const next = `${text.slice(0, trigger.start)}${inserted}${text.slice(trigger.end)}`
  return { text: next, caret: trigger.start + inserted.length }
}

export type UnifiedGroupMentionCandidate =
  | {
      kind: 'person'
      key: string
      accountId: AccountId
      name: string
      avatarUrl: string | null
      dimmed: false
      disabled: false
      ownerName: null
      note: null
    }
  | {
      kind: 'bot'
      key: string
      botId: BotId
      needsInvite?: boolean
      ownerAccountId: AccountId
      ownerName: string | null
      isOwnedBySelf: boolean
      name: string
      dimmed: boolean
      disabled: boolean
      dimmedReason: 'muted' | 'owner-only' | null
    }
  | {
      kind: 'everyone'
      key: 'everyone'
      name: 'everyone'
      dimmed: false
      disabled: false
      ownerName: null
      note: null
    }

function effectiveBotSpeakingMode(
  group: Pick<GroupConversationView, 'speakingMode'>,
  bot: Pick<GroupBotMemberView, 'speakingMode'>
): 'when_mentioned' | 'join_in' | 'muted' {
  return bot.speakingMode === 'conversation' ? group.speakingMode : bot.speakingMode
}

function matchesQuery(value: string, query: string): boolean {
  const q = query.trim().toLowerCase()
  return q === '' || value.toLowerCase().includes(q)
}

/** Invite actions are separate from the active roster and never expand into @everyone. */
export function buildUnifiedGroupMentionCandidates(
  group: Pick<GroupConversationView, 'members' | 'botMembers' | 'speakingMode'>,
  selfAccountId: AccountId | null,
  query = '',
  available: readonly Bot[] = []
): UnifiedGroupMentionCandidate[] {
  const activePeople: GroupPersonMemberView[] = group.members.filter(
    (m) => m.membershipState === 'active'
  )
  const personNameById = new Map<AccountId, string>(
    activePeople.map((m) => [m.accountId, m.displayName || m.accountId])
  )

  const peopleCandidates: UnifiedGroupMentionCandidate[] = activePeople
    .filter((m) => m.accountId !== selfAccountId)
    .filter((m) => matchesQuery(m.displayName || m.accountId, query))
    .map((m) => ({
      kind: 'person' as const,
      key: `person:${m.accountId}`,
      accountId: m.accountId,
      name: m.displayName || m.accountId,
      avatarUrl: m.avatarUrl,
      dimmed: false as const,
      disabled: false as const,
      ownerName: null,
      note: null
    }))

  const botCandidates: UnifiedGroupMentionCandidate[] = group.botMembers
    .filter((b) => b.membershipState === 'active')
    .filter((b) => matchesQuery(b.displayName, query))
    .map((b) => {
      const isOwnedBySelf = selfAccountId !== null && b.ownerAccountId === selfAccountId
      const ownerName = isOwnedBySelf ? null : (personNameById.get(b.ownerAccountId) ?? null)
      const effectiveSpeaking = effectiveBotSpeakingMode(group, b)
      const dimmedReason: 'muted' | 'owner-only' | null =
        effectiveSpeaking === 'muted'
          ? 'muted'
          : b.mentionableBy === 'owner' && !isOwnedBySelf
            ? 'owner-only'
            : null
      return {
        kind: 'bot' as const,
        key: `bot:${b.botId}`,
        botId: b.botId,
        ownerAccountId: b.ownerAccountId,
        ownerName,
        isOwnedBySelf,
        name: b.displayName,
        dimmed: dimmedReason !== null,
        disabled: dimmedReason === 'owner-only',
        dimmedReason
      }
    })
    .sort((a, b) => Number(b.isOwnedBySelf) - Number(a.isOwnedBySelf))

  const everyoneCandidates: UnifiedGroupMentionCandidate[] = matchesQuery('everyone', query)
    ? [
        {
          kind: 'everyone',
          key: 'everyone',
          name: 'everyone',
          dimmed: false,
          disabled: false,
          ownerName: null,
          note: null
        }
      ]
    : []

  const active = new Set<string>(
    group.botMembers.filter((b) => b.membershipState === 'active').map((b) => b.botId)
  )
  const invites: UnifiedGroupMentionCandidate[] = []
  if (selfAccountId && activePeople.some((person) => person.accountId === selfAccountId)) {
    for (const bot of available) {
      if (
        bot.paused ||
        bot.hostId !== 'local' ||
        active.has(bot.id) ||
        !matchesQuery(bot.name, query)
      ) {
        continue
      }
      active.add(bot.id)
      invites.push({
        kind: 'bot',
        key: `invite:${bot.id}`,
        botId: BotIdSchema.parse(bot.id),
        name: bot.name,
        ownerAccountId: selfAccountId,
        ownerName: null,
        isOwnedBySelf: true,
        needsInvite: true,
        dimmed: false,
        disabled: false,
        dimmedReason: null
      })
    }
  }
  return [...peopleCandidates, ...botCandidates, ...everyoneCandidates, ...invites]
}

/** Expand a chosen group mention candidate into structured `MessageMentionView` entries. */
export function mentionsForGroupCandidate(
  candidate: UnifiedGroupMentionCandidate,
  group: Pick<GroupConversationView, 'members' | 'botMembers' | 'speakingMode'>,
  selfAccountId: AccountId | null
): MessageMentionView[] {
  if (candidate.kind === 'person') {
    return [{ kind: 'person', accountId: candidate.accountId, label: candidate.name }]
  }
  if (candidate.kind === 'bot') {
    return candidate.disabled || candidate.needsInvite
      ? []
      : [{ kind: 'bot', botId: candidate.botId, label: candidate.name }]
  }
  const all = buildUnifiedGroupMentionCandidates(group, selfAccountId, '')
  const expanded: MessageMentionView[] = []
  for (const item of all) {
    if (item.kind === 'person') {
      expanded.push({ kind: 'person', accountId: item.accountId, label: item.name })
    } else if (item.kind === 'bot' && !item.disabled && item.dimmedReason !== 'muted') {
      expanded.push({ kind: 'bot', botId: item.botId, label: item.name })
    }
  }
  return expanded
}

/**
 * Resolves group mentions strictly by selected tracked ranges / bounded pending picks,
 * with single-match owner-first disambiguation for manually typed `@BotName` mentions.
 */
export function resolveGroupMentionsForSend(args: {
  trimmed: string
  pendingMentions: readonly MessageMentionView[]
  trackedMentions?: readonly TrackedMention<MessageMentionView>[]
  rawDraft?: string
  group: Pick<GroupConversationView, 'members' | 'botMembers' | 'speakingMode'>
  selfAccountId: AccountId | null
}): MessageMentionView[] | undefined {
  const { trimmed, pendingMentions, trackedMentions, rawDraft, group, selfAccountId } = args
  const matched: MessageMentionView[] = []
  const seenKeys = new Set<string>()
  const coveredBotLabels = new Set<string>()

  const boundedPending = selectBoundedPendingMentions({
    trimmed,
    pendingMentions,
    trackedMentions,
    rawDraft
  })

  const activePersonIds = new Set(
    group.members.filter((m) => m.membershipState === 'active').map((m) => m.accountId)
  )
  const activeBotIds = new Set(
    group.botMembers
      .filter(
        (b) =>
          b.membershipState === 'active' &&
          (b.ownerAccountId === selfAccountId || b.mentionableBy === 'members')
      )
      .map((b) => b.botId)
  )

  for (const mention of boundedPending) {
    if (mention.kind === 'person' && !activePersonIds.has(mention.accountId)) {
      continue
    }
    if (mention.kind === 'bot' && !activeBotIds.has(mention.botId)) {
      continue
    }
    const key = mention.kind === 'bot' ? `bot:${mention.botId}` : `person:${mention.accountId}`
    if (seenKeys.has(key)) {
      continue
    }
    seenKeys.add(key)
    if (mention.kind === 'bot' && mention.label) {
      coveredBotLabels.add(mention.label.trim().toLowerCase())
    }
    matched.push(mention)
  }

  // Fallback for manually typed `@BotName` without using the picker:
  // prefer the sender's own Bot first, then deterministic botId order, never matching 2 Bots for 1 `@name`.
  const mentionableBots = group.botMembers
    .filter(
      (b) =>
        b.membershipState === 'active' &&
        (b.ownerAccountId === selfAccountId || b.mentionableBy === 'members')
    )
    .sort((a, b) => {
      const aOwn = selfAccountId !== null && a.ownerAccountId === selfAccountId
      const bOwn = selfAccountId !== null && b.ownerAccountId === selfAccountId
      if (aOwn !== bOwn) {
        return aOwn ? -1 : 1
      }
      return a.botId.localeCompare(b.botId)
    })

  const lower = trimmed.toLowerCase()
  for (const bot of mentionableBots) {
    const name = bot.displayName.trim()
    const normalized = name.toLowerCase()
    const key = `bot:${bot.botId}`
    if (!name || seenKeys.has(key) || coveredBotLabels.has(normalized)) {
      continue
    }
    if (findBoundaryMentionIndex(lower, normalized) !== -1) {
      seenKeys.add(key)
      coveredBotLabels.add(normalized)
      matched.push({ kind: 'bot', botId: bot.botId, label: name })
    }
  }

  return matched.length > 0 ? matched : undefined
}

/** Build highlightable mention hints for a unified group room from eligible members. */
export function buildGroupMentionHints(
  group: Pick<GroupConversationView, 'botMembers' | 'members'>,
  accountId: AccountId
): MentionLabelHint[] {
  const hints: MentionLabelHint[] = []
  for (const bot of group.botMembers) {
    if (
      bot.membershipState === 'active' &&
      bot.displayName &&
      (bot.ownerAccountId === accountId || bot.mentionableBy === 'members')
    ) {
      hints.push({ kind: 'bot', label: bot.displayName })
    }
  }
  for (const member of group.members) {
    if (member.membershipState === 'active' && member.displayName) {
      hints.push({ kind: 'person', label: member.displayName })
    }
  }
  return hints
}
