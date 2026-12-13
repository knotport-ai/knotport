import {
  buildLocaleLowercaseIndex,
  type LocaleLowercaseIndex
} from '../../../../../shared/locale-lowercase-index'
import {
  AGENT_SESSION_OUTLINE_PREVIEW_MAX_CHARS,
  truncateOutlinePreview
} from '../../../../../shared/agent-session/view/messages/agent-session-conversation-outline'
import type { GroupMessageRailItem, GroupRailSenderRole } from './group-message-rail-types'

export type GroupRailFilterKey = 'all' | 'bot_requests' | `sender:${string}`

export type GroupRailSenderFilter = {
  senderId: string
  senderName: string
  isSelf: boolean
  senderRole: GroupRailSenderRole
  count: number
}

export type GroupRailMatch = { start: number; end: number }

export type GroupRailFilterResult = {
  item: GroupMessageRailItem
  match: GroupRailMatch | null
}

const searchIndexes = new WeakMap<GroupMessageRailItem, LocaleLowercaseIndex>()

function promptSearchIndexOf(item: GroupMessageRailItem): LocaleLowercaseIndex {
  let index = searchIndexes.get(item)
  if (!index) {
    index = buildLocaleLowercaseIndex(
      truncateOutlinePreview(item.promptPreview, AGENT_SESSION_OUTLINE_PREVIEW_MAX_CHARS)
    )
    searchIndexes.set(item, index)
  }
  return index
}

export function extractGroupRailSenderFilters(
  items: readonly GroupMessageRailItem[]
): GroupRailSenderFilter[] {
  const byId = new Map<string, GroupRailSenderFilter>()
  for (const item of items) {
    if (item.senderRole === 'bot') {
      continue
    }
    const existing = byId.get(item.senderId)
    if (existing) {
      existing.count += 1
    } else {
      byId.set(item.senderId, {
        senderId: item.senderId,
        senderName: item.senderName,
        isSelf: item.isSelf,
        senderRole: item.senderRole,
        count: 1
      })
    }
  }
  return Array.from(byId.values()).sort((left, right) => {
    if (left.isSelf !== right.isSelf) {
      return left.isSelf ? -1 : 1
    }
    return 0
  })
}

export function matchesGroupRailFilter(
  item: GroupMessageRailItem,
  filterKey: GroupRailFilterKey
): boolean {
  if (filterKey === 'all') {
    return true
  }
  if (filterKey === 'bot_requests') {
    return item.requestKind === 'bot_request' || item.requestKind === 'delegation'
  }
  const targetSenderId = filterKey.slice('sender:'.length)
  return item.senderId === targetSenderId
}

export function filterGroupRailItems(
  items: readonly GroupMessageRailItem[],
  filterKey: GroupRailFilterKey,
  query: string
): readonly GroupRailFilterResult[] {
  const categoryMatched =
    filterKey === 'all' ? items : items.filter((item) => matchesGroupRailFilter(item, filterKey))
  const needle = buildLocaleLowercaseIndex(query.trim()).text
  if (needle.length === 0) {
    return categoryMatched.map((item) => ({ item, match: null }))
  }

  const results: GroupRailFilterResult[] = []
  for (const item of categoryMatched) {
    const index = promptSearchIndexOf(item)
    const at = index.text.indexOf(needle)
    if (at !== -1) {
      const last = at + needle.length - 1
      results.push({
        item,
        match: {
          start: index.originalStartByNormalizedOffset?.[at] ?? at,
          end: index.originalEndByNormalizedOffset?.[last] ?? last + 1
        }
      })
      continue
    }

    const meta = [item.senderName, ...item.mentionedBotNames].join(' ')
    if (buildLocaleLowercaseIndex(meta).text.includes(needle)) {
      results.push({ item, match: null })
    }
  }
  return results
}
