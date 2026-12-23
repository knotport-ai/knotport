import { truncateOutlinePreview } from '../../../../../shared/agent-session/view/messages/agent-session-conversation-outline'
import { botGroupMentions } from '../../../../../shared/bots/bot-group-mentions'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../../shared/conversations/people'
import { createMarkdownFenceTracker } from '../../../../../shared/markdown/markdown-fence-scanner'

export type GroupRailSenderRole = 'self' | 'member' | 'bot'
export type GroupRailRequestKind = 'message' | 'bot_request' | 'delegation'

export type GroupMessageRailItem = {
  id: string
  scrollKey: string
  senderId: string
  senderName: string
  senderAvatarUrl?: string | null
  isSelf: boolean
  senderRole: GroupRailSenderRole
  requestKind: GroupRailRequestKind
  mentionedBotNames: string[]
  promptPreview: string
  replyPreview?: string
  timestamp: number | null
}

export const GROUP_RAIL_MAX_TICKS = 20
export const GROUP_RAIL_TICK_PITCH_PX = 11
const GROUP_RAIL_MIN_TICKS = 3
const GROUP_RAIL_MAX_HEIGHT_SHARE = 0.7
/** The rail is centered, so this much stays free above it for the chat's floating actions. */
const GROUP_RAIL_HEADER_CLEARANCE_PX = 48
const GROUP_RAIL_LIST_TRIGGER_PX = 24
const GROUP_RAIL_PREVIEW_MAX_CHARS = 200

export function groupRailTickCapacity(listHeight: number): number {
  const height = Math.min(
    listHeight * GROUP_RAIL_MAX_HEIGHT_SHARE,
    listHeight - 2 * GROUP_RAIL_HEADER_CLEARANCE_PX - GROUP_RAIL_LIST_TRIGGER_PX
  )
  const fit = Math.floor(height / GROUP_RAIL_TICK_PITCH_PX)
  return Math.min(GROUP_RAIL_MAX_TICKS, Math.max(GROUP_RAIL_MIN_TICKS, fit))
}

export function parseRailTimestampMs(isoOrMs: string | number | null | undefined): number | null {
  if (typeof isoOrMs === 'number') {
    return Number.isFinite(isoOrMs) ? isoOrMs : null
  }
  if (typeof isoOrMs !== 'string' || !isoOrMs) {
    return null
  }
  const parsed = Date.parse(isoOrMs)
  return Number.isFinite(parsed) ? parsed : null
}

/** Collapse up to two meaningful lines of a prompt or message for rail hover & list previews. */
export function formatGroupRailPromptPreview(text: string): string {
  const lines: string[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const cleaned = rawLine.replace(/\s+/g, ' ').trim()
    if (cleaned.length > 0) {
      lines.push(cleaned)
      if (lines.length === 2) {
        break
      }
    }
  }
  return truncateOutlinePreview(lines.join(' '), GROUP_RAIL_PREVIEW_MAX_CHARS)
}

/** Strip markdown fences/markers and extract up to two lines of a reply snippet. */
export function formatGroupRailReplyPreview(text: string): string {
  const lines: string[] = []
  const fences = createMarkdownFenceTracker()
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (fences.consume(trimmed) || fences.insideFence) {
      continue
    }
    const plain = trimmed
      .replace(/^(?:[#>]+|[-*+]|\d+[.)])\s+/, '')
      .replace(/\*\*|`/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!/[\p{L}\p{N}]/u.test(plain)) {
      continue
    }
    lines.push(plain)
    if (lines.length === 2) {
      break
    }
  }
  return truncateOutlinePreview(lines.join(' '), GROUP_RAIL_PREVIEW_MAX_CHARS)
}

export function uniqueRailNames(names: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const name of names) {
    const trimmed = name.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      result.push(trimmed)
    }
  }
  return result
}

export function extractMentionedBotNames(
  body: string,
  mentions: MessageView['mentions'],
  botTargets: readonly { id: string; name: string }[]
): string[] {
  const names: string[] = []
  const botById = new Map(botTargets.map((bot) => [bot.id, bot.name]))

  if (mentions) {
    for (const mention of mentions) {
      if (mention.kind === 'bot') {
        names.push(botById.get(mention.botId) ?? mention.label ?? mention.botId)
      }
    }
  }

  if (botTargets.length > 0 && body.includes('@')) {
    const found = botGroupMentions(
      body,
      botTargets,
      botTargets.map((bot) => bot.id)
    )
    for (const mention of found) {
      if (mention.match === 'member') {
        for (const id of mention.ids) {
          const name = botById.get(id)
          if (name) {
            names.push(name)
          }
        }
      } else if (mention.match === 'everyone') {
        names.push('everyone')
      }
    }
  }

  return uniqueRailNames(names)
}

export function resolveDelegationRailItem(
  delegation: DelegationView,
  viewerAccountId: AccountId | null,
  resolvePerson: (accountId: AccountId) => { name: string; avatarUrl: string | null },
  resolveBot: (botId: string) => string
): GroupMessageRailItem {
  const isBotSender = delegation.fromKind === 'bot' && delegation.fromBotId !== null
  const isSelf =
    !isBotSender && viewerAccountId !== null && delegation.fromAccountId === viewerAccountId
  const senderRole: GroupRailSenderRole = isBotSender ? 'bot' : isSelf ? 'self' : 'member'
  const senderId = isBotSender ? delegation.fromBotId! : delegation.fromAccountId
  const person = isBotSender ? null : resolvePerson(delegation.fromAccountId)
  const senderName = isBotSender ? resolveBot(delegation.fromBotId!) : person!.name
  const mentionedBotNames =
    delegation.toKind === 'bot' && delegation.toBotId ? [resolveBot(delegation.toBotId)] : []
  const replyRaw = delegation.resultText ?? delegation.questionText ?? ''
  const replyPreview = replyRaw ? formatGroupRailReplyPreview(replyRaw) : undefined

  return {
    id: `delegation:${delegation.id}`,
    scrollKey: delegation.id,
    senderId,
    senderName,
    ...(person?.avatarUrl ? { senderAvatarUrl: person.avatarUrl } : {}),
    isSelf,
    senderRole,
    requestKind: 'delegation',
    mentionedBotNames,
    promptPreview: formatGroupRailPromptPreview(delegation.subject),
    ...(replyPreview ? { replyPreview } : {}),
    timestamp: parseRailTimestampMs(delegation.createdAt)
  }
}

/** Sample ticks evenly while preserving both ends, the active tick, and focused/previewed ticks. */
export function selectGroupRailTicks({
  items,
  keepIds = [],
  maxTicks = GROUP_RAIL_MAX_TICKS
}: {
  items: readonly GroupMessageRailItem[]
  keepIds?: readonly (string | null)[]
  maxTicks?: number
}): readonly GroupMessageRailItem[] {
  if (items.length <= maxTicks) {
    return items
  }

  const maxIndex = items.length - 1
  const sampled = new Set<number>()
  for (let slot = 0; slot < maxTicks; slot += 1) {
    sampled.add(Math.round((slot * maxIndex) / (maxTicks - 1)))
  }

  const kept = new Set<number>([0, maxIndex])
  for (const id of keepIds) {
    const index = id === null ? -1 : items.findIndex((item) => item.id === id)
    if (index >= 0) {
      kept.add(index)
    }
  }

  for (const keep of kept) {
    if (sampled.has(keep)) {
      continue
    }
    sampled.add(keep)
    let evict: number | null = null
    let evictDistance = Number.POSITIVE_INFINITY
    for (const index of sampled) {
      const distance = Math.abs(index - keep)
      if (!kept.has(index) && distance < evictDistance) {
        evict = index
        evictDistance = distance
      }
    }
    if (evict !== null) {
      sampled.delete(evict)
    }
  }

  const ordered: GroupMessageRailItem[] = []
  for (const index of Array.from(sampled).sort((left, right) => left - right)) {
    const item = items[index]
    if (item) {
      ordered.push(item)
    }
  }
  return ordered
}
